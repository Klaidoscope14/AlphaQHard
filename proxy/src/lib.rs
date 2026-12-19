//! The AI gateway. Apps send OpenAI-format requests here instead of to the
//! provider; we forward them unchanged (apart from asking for usage), pass
//! the answer straight back, and record token usage.
//!
//! Runs as a normal server (laptop, Fargate) or inside AWS Lambda behind a
//! function URL (see `lambda`). In the customer's account the base URL apps
//! use is `https://<proxy>/s/<secret>/a/<app>/<version>/v1`: the secret keeps
//! strangers out, and the app and version label requests with no code change.

pub mod after;
pub mod body;
pub mod conversation;
pub mod events;
pub mod held;
pub mod lambda;
pub mod loops;
pub mod rules;
pub mod sse;
pub mod trial;

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aq_types::{AppMode, AppRule, ConversationInfo, LoopInfo, MAX_LABEL, Usage, UsageEvent, clean_label, clip};
use axum::body::{Body, Bytes};
use std::collections::HashMap;

use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::StreamExt;
use serde_json::{Value, json};
use tokio_stream::wrappers::ReceiverStream;
use tracing::{debug, warn};

use crate::after::{After, Busy};
use crate::events::{Direct, EventSender, FlushSettings};
use crate::held::HeldCalls;
use crate::rules::{RulesHandle, RulesSettings, Waited};
use crate::sse::UsageScanner;

/// Request headers apps may set to label a request. Removed before forwarding.
const HDR_APP: &str = "x-aq-app";
const HDR_VERSION: &str = "x-aq-version";
const HDR_USER: &str = "x-aq-user";
/// Response header with the time the proxy spent before forwarding.
const HDR_OVERHEAD: &str = "x-aq-overhead-us";
/// Response header set when the owner's model switch was applied: "from -> to".
const HDR_SWITCHED: &str = "x-aq-model-switched";
/// Recorded as the finish reason of a call refused by a budget rule (same as the error code).
pub const BUDGET_REFUSED: &str = "aq_budget_reached";
/// How long past the hold deadline to wait for the owner's default to apply.
const HOLD_GRACE: Duration = Duration::from_secs(15);
/// While holding, look again at least this often, so the held-calls count
/// keeps being reported (the limit service forgets counts after ~15 s).
const HOLD_HEARTBEAT: Duration = Duration::from_secs(5);
/// Largest request accepted (prompts with images can be several MB).
const MAX_BODY: usize = 10 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const SILENCE_TIMEOUT: Duration = Duration::from_secs(180);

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
    /// Limit service endpoint for held-call counts, e.g. http://127.0.0.1:8083/v1/held
    pub held_url: String,
    /// Longest any request is held, whatever the rules say.
    pub max_hold: Duration,
    /// If set, requests must use the `/s/<secret>/...` paths (required on a public URL).
    pub proxy_secret: Option<String>,
    /// Running inside AWS Lambda: no background tasks between requests.
    pub lambda: bool,
    /// Most calls that may wait for one app, in all copies together.
    pub max_waiting: u32,
}

impl Config {
    pub fn from_env() -> Self {
        let var = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        let rules_url = var("RULES_URL", "http://127.0.0.1:8083/v1/rules");
        Self {
            held_url: std::env::var("HELD_URL").unwrap_or_else(|_| held::url_beside_rules(&rules_url)),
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
            rules_url,
            rules_interval: Duration::from_millis(var("RULES_INTERVAL_MS", "2000").parse().unwrap_or(2000)),
            max_hold: Duration::from_secs(var("MAX_HOLD_S", "300").parse().unwrap_or(300)),
            proxy_secret: std::env::var("PROXY_SECRET").ok().filter(|s| !s.is_empty()),
            lambda: std::env::var("AWS_LAMBDA_RUNTIME_API").is_ok(),
            max_waiting: var("MAX_WAITING", "").parse().unwrap_or(if std::env::var("AWS_LAMBDA_RUNTIME_API").is_ok() { 5 } else { 1000 }),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    cfg: Arc<Config>,
    http: reqwest::Client,
    events: EventSender,
    rules: RulesHandle,
    held: HeldCalls,
    finished_tests: trial::Finished,
    after: After,
}

/// What is left to do after an answer, in Lambda mode.
#[derive(Clone)]
pub struct Background {
    pub after: After,
    pub usage: Arc<Direct>,
}

/// Builds the proxy's routes; in server mode also starts its background tasks.
pub fn build(cfg: Config) -> Router {
    build_with_sender(cfg).0
}

/// Like `build`, plus the usage sender's task (server mode), so shutdown can
/// wait until queued usage is sent.
pub fn build_with_sender(cfg: Config) -> (Router, Option<tokio::task::JoinHandle<()>>) {
    let (router, sender, _) = assemble(cfg);
    (router, sender)
}

/// For AWS Lambda: the routes, and what to do after each answer.
pub fn build_for_lambda(cfg: Config) -> (Router, Background) {
    let (router, _, background) = assemble(Config { lambda: true, ..cfg });
    (router, background.expect("always there in Lambda mode"))
}

fn assemble(cfg: Config) -> (Router, Option<tokio::task::JoinHandle<()>>, Option<Background>) {
    let http = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        // Longest silence allowed; answers may stream for as long as they like.
        .read_timeout(SILENCE_TIMEOUT)
        .pool_idle_timeout(Duration::from_secs(90))
        // A redirect would take the prompt and the provider key to another
        // address. The app gets the provider's answer as it is.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("http client");
    let rules_settings = RulesSettings {
        url: cfg.rules_url.clone(),
        api_key: cfg.api_key.clone(),
        tenant_id: cfg.tenant_id.clone(),
        interval: cfg.rules_interval,
    };
    let after = After::default();
    let (events, rules, sender, background) = if cfg.lambda {
        let usage = events::direct(http.clone(), cfg.ingest_url.clone(), cfg.api_key.clone(), after.clone());
        (
            EventSender::Direct(usage.clone()),
            rules::lazy(http.clone(), rules_settings, after.clone()),
            None,
            Some(Background { after: after.clone(), usage }),
        )
    } else {
        let flush = FlushSettings {
            ingest_url: cfg.ingest_url.clone(),
            api_key: cfg.api_key.clone(),
            interval: cfg.flush_interval,
            batch_size: cfg.batch_size,
        };
        let (events, task) = events::start(http.clone(), flush);
        (events, rules::start(http.clone(), rules_settings), Some(task), None)
    };
    let open_routes = cfg.proxy_secret.is_none();
    let held = HeldCalls::new(http.clone(), cfg.held_url.clone(), cfg.api_key.clone(), cfg.tenant_id.clone());
    let state = AppState { cfg: Arc::new(cfg), http, events, rules, finished_tests: Default::default(), held, after };
    // OpenAI clients add /chat/completions to whatever base URL they are given.
    let mut router = Router::new()
        .route("/s/{secret}/v1/chat/completions", post(chat_via_path))
        .route("/s/{secret}/a/{app}/{version}/v1/chat/completions", post(chat_via_path))
        .route("/healthz", get(|| async { "ok" }));
    if open_routes {
        // Private network or laptop only: no secret needed.
        router = router.route("/v1/chat/completions", post(chat)).route("/chat/completions", post(chat));
    }
    (router.layer(DefaultBodyLimit::max(MAX_BODY)).with_state(state), sender, background)
}

/// Checks the secret in the path and turns path labels into label headers.
async fn chat_via_path(
    State(state): State<AppState>,
    Path(params): Path<HashMap<String, String>>,
    mut headers: HeaderMap,
    body: Bytes,
) -> Response {
    let given = params.get("secret").map(String::as_str).unwrap_or_default();
    match state.cfg.proxy_secret.as_deref() {
        Some(secret) if constant_time_eq(secret.as_bytes(), given.as_bytes()) => {}
        Some(_) => return (StatusCode::NOT_FOUND, "not found").into_response(),
        None => {} // no secret configured (local use)
    }
    for (name, key) in [(HDR_APP, "app"), (HDR_VERSION, "version")] {
        if let Some(v) = params.get(key).and_then(|v| HeaderValue::from_str(v).ok()) {
            headers.insert(HeaderName::from_static(name), v);
        }
    }
    chat(State(state), headers, body).await
}

/// Compares secrets without leaking, through timing, how much of a guess was right.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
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
    /// The model the app asked for, if the owner's switch changed it.
    switched_from: Option<String>,
    streamed: bool,
    event_id: String,
    loop_info: Option<LoopInfo>,
    conversation: Option<ConversationInfo>,
    /// A copied call for a cost test, if one is running.
    copy: Option<tokio::task::JoinHandle<()>>,
    /// Until its usage is recorded, this call is not over.
    _busy: Busy,
}

impl Pending {
    /// Records a call the provider never worked on, so it cost nothing.
    async fn record_free(self, status: u16) {
        self.record(status, Some(Usage::default()), None).await;
    }

    /// `usage` is `None` if the provider did (or may have done) the work but
    /// did not say how much.
    async fn record(self, status: u16, usage: Option<Usage>, finish_reason: Option<String>) {
        if usage.is_none() {
            warn!(model = %self.model, "provider answer had no token usage");
        }
        self.state.events.send(UsageEvent {
            event_id: self.event_id,
            tenant_id: self.state.cfg.tenant_id.clone(),
            app: self.app,
            version: self.version,
            end_user: self.end_user,
            provider: self.state.cfg.provider.clone(),
            model: self.model,
            switched_from: self.switched_from,
            usage: usage.unwrap_or_default(),
            usage_missing: usage.is_none(),
            latency_ms: self.started.elapsed().as_millis() as u64,
            status,
            streamed: self.streamed,
            ts_ms: self.ts_ms,
            finish_reason,
            loop_info: self.loop_info,
            test: None,
            conversation: self.conversation,
        })
        .await;
        // Without time after the answer, the copy must end within this call.
        if let Some(copy) = self.copy.filter(|_| self.state.cfg.lambda && !self.state.after.on()) {
            let _ = copy.await;
        }
    }
}

async fn chat(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let started = Instant::now();
    let ts_ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);

    // The rules below need to read the request, so one we cannot read goes nowhere.
    let Some(mut asked) = body::read(&body) else {
        warn!(bytes = body.len(), "refused a call that is not readable JSON");
        return bad_request("the request body must be a JSON object");
    };
    let mut model = asked.get("model").and_then(Value::as_str).unwrap_or("unknown").to_string();
    let streamed = asked.get("stream").and_then(Value::as_bool) == Some(true);
    if asked.get("stream_options").is_some_and(|o| !o.is_object() && !o.is_null()) {
        return bad_request("stream_options must be an object");
    }

    let label = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    // Cleaned before the rules are looked up, so they are found under the name we count.
    let name = |header: &str, default: &str| label(header).and_then(|v| clean_label(&v)).unwrap_or_else(|| default.to_string());
    let app = name(HDR_APP, &state.cfg.default_app);

    let salt = state.cfg.proxy_secret.as_deref().unwrap_or(&state.cfg.tenant_id);
    let mut pending = Pending {
        version: name(HDR_VERSION, &state.cfg.default_version),
        end_user: label(HDR_USER).map(|u| clip(&u, MAX_LABEL).to_string()),
        app: app.clone(),
        state: state.clone(),
        started,
        ts_ms,
        model: model.clone(),
        switched_from: None,
        streamed,
        event_id: uuid::Uuid::new_v4().to_string(),
        loop_info: loops::find(&asked, salt),
        conversation: None,
        copy: None,
        _busy: state.after.work(),
    };

    pending.conversation = conversation::find(&asked, salt, &app, pending.end_user.as_deref());

    // Apply the owner's rules: wait while held, refuse when stopped.
    let rule = match wait_for_go(&state, &app, started).await {
        Ok(rule) => rule,
        Err(message) => {
            // The budget stopped it, not the loop guard.
            pending.loop_info = None;
            // Marked so the log can tell it from a provider's own 429 (rate limit).
            pending.record(429, Some(Usage::default()), Some(BUDGET_REFUSED.to_string())).await;
            return budget_refusal(&message);
        }
    };
    if let Some(l) = pending.loop_info.as_mut().filter(|l| rule.loops.as_ref().is_some_and(|r| r.refuses(l))) {
        l.cut = true;
        let answer = loop_refusal(l);
        pending.record_free(400).await;
        return answer;
    }

    // Owner-approved model switch.
    let mut switched = None;
    if let Some(to) = rule.model_switch.get(&model) {
        asked["model"] = json!(to);
        switched = Some(format!("{model} -> {to}"));
        pending.switched_from = Some(std::mem::replace(&mut model, to.clone()));
    }
    pending.model = model;
    if let Some(test) = &rule.test {
        let original =
            trial::Original { event_id: pending.event_id.clone(), app, end_user: pending.end_user.clone() };
        pending.copy = trial::start(&state, test, &asked, &headers, original);
    }

    let out_body = if streamed || switched.is_some() {
        if streamed {
            // Ask for token usage at the end of the stream; harmless to clients.
            asked["stream_options"]["include_usage"] = json!(true);
        }
        Bytes::from(serde_json::to_vec(&asked).unwrap_or_else(|_| body.to_vec()))
    } else {
        body
    };

    // In its own task: if the app gives up waiting, the provider still finishes
    // and charges for the call, so we must still hear what it used.
    match tokio::spawn(forward(pending, forward_headers(&headers), out_body, switched)).await {
        Ok(answer) => answer,
        Err(e) => {
            warn!(error = %e, "forwarding failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// Sends the request to the provider, passes the answer back and records usage.
async fn forward(pending: Pending, headers: HeaderMap, body: Bytes, switched: Option<String>) -> Response {
    let (state, started) = (pending.state.clone(), pending.started);
    let url = format!("{}/chat/completions", state.cfg.upstream_base.trim_end_matches('/'));
    let overhead_us = started.elapsed().as_micros();
    debug!(overhead_us, "forwarding request");
    let upstream = match state.http.post(&url).headers(headers).body(body).send().await {
        Ok(r) => r,
        Err(e) => {
            warn!(error = %e, "could not reach provider");
            if e.is_connect() {
                pending.record_free(502).await;
            } else {
                pending.record(502, None, None).await; // sent, but no answer came back
            }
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
        let usage = parsed.as_ref().and_then(|v| v.get("usage").and_then(Usage::from_openai)).or(free_if_refused(status));
        let reason = parsed.as_ref().and_then(sse::finish_reason);
        let body = if state.cfg.lambda && !state.after.on() && pending.copy.is_some() {
            // Hand over the answer first, then finish measuring the copy.
            let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(1);
            tokio::spawn(async move {
                let _ = tx.send(Ok(bytes)).await;
                pending.record(status.as_u16(), usage, reason).await;
                drop(tx);
            });
            Body::from_stream(ReceiverStream::new(rx))
        } else {
            pending.record(status.as_u16(), usage, reason).await;
            Body::from(bytes)
        };
        let mut resp = Response::new(body);
        *resp.status_mut() = status;
        *resp.headers_mut() = resp_headers;
        resp
    }
}

/// A provider that answers with an error, or sends us elsewhere, and reports no
/// usage charged nothing.
fn free_if_refused(status: StatusCode) -> Option<Usage> {
    (status.as_u16() >= 300).then(Usage::default)
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Waits while the app is on hold. Returns the rule to apply, or the reason
/// the request is refused. While waiting, the call is counted in the held-calls
/// report; when it leaves, the count goes down (and is reported if it hit 0).
async fn wait_for_go(state: &AppState, app: &str, started: Instant) -> Result<AppRule, String> {
    let mut guard = None;
    let out = hold_loop(state, app, started, &mut guard).await;
    // Leave the count first, then report it (0 if this was the last held call).
    let was_held = guard.take().is_some();
    if was_held {
        state.held.report(app).await;
    }
    out
}

async fn hold_loop(
    state: &AppState,
    app: &str,
    started: Instant,
    guard: &mut Option<held::HeldGuard>,
) -> Result<AppRule, String> {
    let mut rules = state.rules.clone();
    let mut held = false;
    loop {
        let rule = rules.app_rule(app).await;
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
                if guard.is_none() {
                    // On Lambda each waiting call keeps one copy of the function
                    // busy, and AWS limits those for the customer's whole account.
                    let waiting = rule.waiting.max(state.held.count(app));
                    if waiting >= state.cfg.max_waiting {
                        return Err(format!("AI budget reached for {app}; {waiting} calls are already waiting for a decision"));
                    }
                    *guard = Some(state.held.enter(app));
                }
                state.held.report(app).await;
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
                match rules.wait(left.min(HOLD_HEARTBEAT)).await {
                    Waited::Recheck => {}
                    // Only a heartbeat: the real wait isn't over yet.
                    Waited::TimedOut if left > HOLD_HEARTBEAT => {}
                    Waited::Gone => return Ok(AppRule::default()), // rules task gone: fail open
                    Waited::TimedOut => {
                        return Err(format!("AI budget reached for {app}; held too long without a decision"));
                    }
                }
            }
        }
    }
}

/// OpenAI-style error for a call that cannot be a valid one.
fn bad_request(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({"error": {"message": message, "type": "invalid_request_error"}}))).into_response()
}

/// OpenAI-style error for a call blocked by a budget. The header keeps OpenAI
/// SDKs from trying again by themselves, as they do for other 429s.
fn budget_refusal(message: &str) -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        [("x-should-retry", "false")],
        Json(json!({"error": {"message": message, "type": "budget_limit", "code": "aq_budget_reached"}})),
    )
        .into_response()
}

/// Error for a call that is part of a loop. Code 400 and the header keep OpenAI
/// SDKs from trying again by themselves.
fn loop_refusal(l: &LoopInfo) -> Response {
    let message = format!(
        "stopped: this agent called {} {} times in a row with the same input and got the same result",
        l.tool, l.repeats
    );
    (
        StatusCode::BAD_REQUEST,
        [("x-should-retry", "false")],
        Json(json!({"error": {"message": message, "type": "agent_loop", "code": "aq_loop_stopped"}})),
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
        // Recorded before `tx` is dropped, so in Lambda the response (and the
        // invocation) only ends once the usage has been sent.
        pending.record(final_status, usage.or(free_if_refused(status)), reason).await;
        drop(tx);
    });
    let mut resp = Response::new(Body::from_stream(ReceiverStream::new(rx)));
    *resp.status_mut() = status;
    *resp.headers_mut() = headers;
    resp
}

/// Copies the app's headers for the provider, minus our labels, headers that
/// belong to one connection only, and what Lambda adds about the caller, which
/// the provider would not have seen without us.
fn forward_headers(incoming: &HeaderMap) -> HeaderMap {
    let mut out = HeaderMap::new();
    let named: Vec<String> = incoming
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(',').map(|n| n.trim().to_ascii_lowercase()))
        .collect();
    for (k, v) in incoming {
        let name = k.as_str();
        if is_hop_header(k)
            || name == "host"
            || name.starts_with("x-aq-")
            || matches!(name, "cookie" | "forwarded" | "x-real-ip")
            || ["x-forwarded-", "x-amzn-", "x-amz-"].iter().any(|p| name.starts_with(p))
            || named.iter().any(|n| n == name)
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
