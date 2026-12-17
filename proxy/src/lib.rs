//! The AI gateway. Apps send OpenAI-format requests here instead of to the
//! provider; we forward them unchanged (apart from asking for usage), pass
//! the answer straight back, and record token usage in the background.

pub mod events;
pub mod rules;
pub mod sse;

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aq_types::{AppMode, AppRule, Usage, UsageEvent};
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::StreamExt;
use serde_json::{Value, json};
use tokio_stream::wrappers::ReceiverStream;
use tracing::{debug, warn};

use crate::events::{EventSender, FlushSettings};
use crate::rules::{RulesRx, RulesSettings};
use crate::sse::UsageScanner;

/// Request headers apps may set to label a request. Removed before forwarding.
const HDR_APP: &str = "x-aq-app";
const HDR_VERSION: &str = "x-aq-version";
const HDR_USER: &str = "x-aq-user";
/// Response header with the time the proxy spent before forwarding.
const HDR_OVERHEAD: &str = "x-aq-overhead-us";
/// Response header set when the owner's model switch was applied: "from -> to".
const HDR_SWITCHED: &str = "x-aq-model-switched";
/// How long past the hold deadline to wait for the owner's default to apply.
const HOLD_GRACE: Duration = Duration::from_secs(15);

/// Settings, read from environment variables.
#[derive(Debug, Clone)]
pub struct Config {
    pub listen: String,
    /// Provider's OpenAI-compatible base URL, e.g. https://api-cdn.thehive.ai/api/v3
    pub upstream_base: String,
    pub provider: String,
    pub ingest_url: String,
    pub api_key: String,
    pub tenant_id: String,
    pub default_app: String,
    pub default_version: String,
    pub flush_interval: Duration,
    pub batch_size: usize,
    /// Limit service rules endpoint, e.g. http://127.0.0.1:8083/v1/rules
    pub rules_url: String,
    pub rules_interval: Duration,
    /// Longest any request is held, whatever the rules say.
    pub max_hold: Duration,
}

impl Config {
    pub fn from_env() -> Self {
        let var = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        Self {
            listen: var("PROXY_LISTEN", "127.0.0.1:8080"),
            upstream_base: var("UPSTREAM_BASE_URL", "https://api-cdn.thehive.ai/api/v3"),
            provider: var("PROVIDER", "hive"),
            ingest_url: var("INGEST_URL", "http://127.0.0.1:8081/v1/events"),
            api_key: var("AQ_API_KEY", "dev-key"),
            tenant_id: var("TENANT_ID", "dev"),
            default_app: var("DEFAULT_APP", "default-app"),
            default_version: var("DEFAULT_VERSION", "v1"),
            flush_interval: Duration::from_millis(
                var("FLUSH_INTERVAL_MS", "2000").parse().unwrap_or(2000),
            ),
            batch_size: var("BATCH_SIZE", "100").parse().unwrap_or(100),
            rules_url: var("RULES_URL", "http://127.0.0.1:8083/v1/rules"),
            rules_interval: Duration::from_millis(var("RULES_INTERVAL_MS", "2000").parse().unwrap_or(2000)),
            max_hold: Duration::from_secs(var("MAX_HOLD_S", "300").parse().unwrap_or(300)),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    cfg: Arc<Config>,
    http: reqwest::Client,
    events: EventSender,
    rules: RulesRx,
}

/// Builds the proxy's routes and starts its background usage sender.
pub fn build(cfg: Config) -> Router {
    let http = reqwest::Client::builder()
        .pool_idle_timeout(Duration::from_secs(90))
        .build()
        .expect("http client");
    let events = events::start(
        http.clone(),
        FlushSettings {
            ingest_url: cfg.ingest_url.clone(),
            api_key: cfg.api_key.clone(),
            interval: cfg.flush_interval,
            batch_size: cfg.batch_size,
        },
    );
    let rules = rules::start(
        http.clone(),
        RulesSettings {
            url: cfg.rules_url.clone(),
            api_key: cfg.api_key.clone(),
            tenant_id: cfg.tenant_id.clone(),
            interval: cfg.rules_interval,
        },
    );
    let state = AppState { cfg: Arc::new(cfg), http, events, rules };
    Router::new()
        // OpenAI clients add /chat/completions to whatever base URL they are given.
        .route("/v1/chat/completions", post(chat))
        .route("/chat/completions", post(chat))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(state)
}

/// Everything known about a request before the answer arrives.
struct Pending {
    state: AppState,
    started: Instant,
    ts_ms: u64,
    app: String,
    version: String,
    end_user: Option<String>,
    model: String,
    streamed: bool,
}

impl Pending {
    fn record(self, status: u16, usage: Option<Usage>) {
        self.record_with(status, usage, None);
    }

    fn record_with(self, status: u16, usage: Option<Usage>, finish_reason: Option<String>) {
        if usage.is_none() && status < 400 {
            warn!(model = %self.model, "provider answer had no token usage");
        }
        self.state.events.send(UsageEvent {
            event_id: uuid::Uuid::new_v4().to_string(),
            tenant_id: self.state.cfg.tenant_id.clone(),
            app: self.app,
            version: self.version,
            end_user: self.end_user,
            provider: self.state.cfg.provider.clone(),
            model: self.model,
            usage: usage.unwrap_or_default(),
            latency_ms: self.started.elapsed().as_millis() as u64,
            status,
            streamed: self.streamed,
            ts_ms: self.ts_ms,
            finish_reason,
        });
    }
}

async fn chat(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let started = Instant::now();
    let ts_ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);

    // Read the request. Anything that is not JSON is forwarded untouched.
    let mut parsed: Option<Value> = serde_json::from_slice(&body).ok();
    let mut model = parsed
        .as_ref()
        .and_then(|v| v.get("model"))
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let streamed = parsed.as_ref().and_then(|v| v.get("stream")).and_then(Value::as_bool) == Some(true);

    let label = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let app = label(HDR_APP).unwrap_or_else(|| state.cfg.default_app.clone());

    // Apply the owner's rules: wait while held, refuse when stopped.
    let rule = match wait_for_go(&state, &app, started).await {
        Ok(rule) => rule,
        Err(message) => {
            let p = Pending {
                version: label(HDR_VERSION).unwrap_or_else(|| state.cfg.default_version.clone()),
                end_user: label(HDR_USER),
                app,
                state: state.clone(),
                started,
                ts_ms,
                model,
                streamed,
            };
            p.record(429, None);
            return budget_refusal(&message);
        }
    };

    // Owner-approved model switch.
    let mut switched = None;
    if let (Some(to), Some(v)) = (rule.model_switch.get(&model), parsed.as_mut()) {
        v["model"] = json!(to);
        switched = Some(format!("{model} -> {to}"));
        model = to.clone();
    }

    let out_body = match parsed.as_mut() {
        Some(v) if streamed || switched.is_some() => {
            if streamed {
                // Ask for token usage at the end of the stream; harmless to clients.
                v["stream_options"]["include_usage"] = json!(true);
            }
            Bytes::from(serde_json::to_vec(v).unwrap_or_else(|_| body.to_vec()))
        }
        _ => body,
    };

    let pending = Pending {
        app,
        version: label(HDR_VERSION).unwrap_or_else(|| state.cfg.default_version.clone()),
        end_user: label(HDR_USER),
        state: state.clone(),
        started,
        ts_ms,
        model,
        streamed,
    };

    let url = format!("{}/chat/completions", state.cfg.upstream_base.trim_end_matches('/'));
    let overhead_us = started.elapsed().as_micros();
    debug!(overhead_us, "forwarding request");
    let upstream = match state.http.post(&url).headers(forward_headers(&headers)).body(out_body).send().await {
        Ok(r) => r,
        Err(e) => {
            warn!(error = %e, "could not reach provider");
            pending.record(502, None);
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({"error": {"message": "proxy could not reach the AI provider"}})),
            )
                .into_response();
        }
    };

    let status = upstream.status();
    let mut resp_headers = HeaderMap::new();
    for (k, v) in upstream.headers() {
        if !is_hop_header(k) {
            resp_headers.insert(k.clone(), v.clone());
        }
    }
    if let Ok(v) = HeaderValue::from_str(&overhead_us.to_string()) {
        resp_headers.insert(HeaderName::from_static(HDR_OVERHEAD), v);
    }
    if let Some(v) = switched.as_deref().and_then(|s| HeaderValue::from_str(s).ok()) {
        resp_headers.insert(HeaderName::from_static(HDR_SWITCHED), v);
    }
    let is_sse = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.starts_with("text/event-stream"));

    if is_sse {
        stream_back(pending, status, resp_headers, upstream)
    } else {
        let bytes = upstream.bytes().await.unwrap_or_default();
        let parsed = serde_json::from_slice::<Value>(&bytes).ok();
        let usage = parsed.as_ref().and_then(|v| v.get("usage").and_then(Usage::from_openai));
        let reason = parsed.as_ref().and_then(sse::finish_reason);
        pending.record_with(status.as_u16(), usage, reason);
        let mut resp = Response::new(Body::from(bytes));
        *resp.status_mut() = status;
        *resp.headers_mut() = resp_headers;
        resp
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Waits while the app is on hold. Returns the rule to apply, or the reason
/// the request is refused.
async fn wait_for_go(state: &AppState, app: &str, started: Instant) -> Result<AppRule, String> {
    let mut rx = state.rules.clone();
    let mut held = false;
    loop {
        let rule = rx.borrow_and_update().apps.get(app).cloned().unwrap_or_default();
        match rule.mode {
            AppMode::Normal | AppMode::Warning => {
                if held {
                    debug!(app, waited_ms = started.elapsed().as_millis() as u64, "hold released");
                }
                return Ok(rule);
            }
            AppMode::Stopped => {
                return Err(rule.message.unwrap_or_else(|| format!("AI calls for {app} are stopped")));
            }
            AppMode::Holding => {
                held = true;
                // Wait until the owner's deadline (plus time for the default to
                // apply), but never longer than this proxy's own maximum.
                let until_deadline = rule
                    .hold_until_ms
                    .map(|t| Duration::from_millis(t.saturating_sub(now_ms())) + HOLD_GRACE)
                    .unwrap_or(state.cfg.max_hold);
                let left = until_deadline.min(state.cfg.max_hold.saturating_sub(started.elapsed()));
                if left.is_zero() {
                    return Err(format!("AI budget reached for {app}; held too long without a decision"));
                }
                tokio::select! {
                    changed = rx.changed() => {
                        if changed.is_err() {
                            return Ok(AppRule::default()); // rules task gone: fail open
                        }
                    }
                    _ = tokio::time::sleep(left) => {
                        return Err(format!("AI budget reached for {app}; held too long without a decision"));
                    }
                }
            }
        }
    }
}

/// OpenAI-style error for a call blocked by a budget.
fn budget_refusal(message: &str) -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        Json(json!({"error": {"message": message, "type": "budget_limit", "code": "aq_budget_reached"}})),
    )
        .into_response()
}

/// Passes a streamed answer through as it arrives, reading usage on the way.
fn stream_back(pending: Pending, status: StatusCode, headers: HeaderMap, upstream: reqwest::Response) -> Response {
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(64);
    tokio::spawn(async move {
        let mut scanner = UsageScanner::default();
        let mut stream = upstream.bytes_stream();
        let mut final_status = status.as_u16();
        while let Some(chunk) = stream.next().await {
            match chunk {
                Ok(bytes) => {
                    scanner.feed(&bytes);
                    if tx.send(Ok(bytes)).await.is_err() {
                        // The app hung up; stop reading so the provider stops generating.
                        final_status = 499;
                        break;
                    }
                }
                Err(e) => {
                    warn!(error = %e, "provider stream broke");
                    let _ = tx.send(Err(std::io::Error::other(e))).await;
                    final_status = 502;
                    break;
                }
            }
        }
        let (usage, reason) = scanner.finish();
        pending.record_with(final_status, usage, reason);
    });
    let mut resp = Response::new(Body::from_stream(ReceiverStream::new(rx)));
    *resp.status_mut() = status;
    *resp.headers_mut() = headers;
    resp
}

/// Copies the app's headers for the provider, minus our labels and headers
/// that belong to one connection only.
fn forward_headers(incoming: &HeaderMap) -> HeaderMap {
    let mut out = HeaderMap::new();
    for (k, v) in incoming {
        let name = k.as_str();
        if is_hop_header(k)
            || name == "host"
            || name.starts_with("x-aq-")
            // We must read the answer, so it cannot come back compressed.
            || name == "accept-encoding"
        {
            continue;
        }
        out.append(k.clone(), v.clone());
    }
    out
}

fn is_hop_header(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "connection" | "keep-alive" | "transfer-encoding" | "te" | "trailer" | "upgrade"
            | "proxy-authorization" | "proxy-authenticate" | "content-length" | "content-encoding"
    )
}
