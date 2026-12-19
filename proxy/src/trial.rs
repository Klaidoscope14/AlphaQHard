//! "Try before you switch": copies a few live calls to another model (or a
//! lower answer limit) and measures what they cost. The app's own answer is
//! never touched; the copy's answer is measured and thrown away here, in the
//! customer's account. The copy uses the request's own provider key, so no key
//! or prompt is ever stored.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use aq_types::{TEST_VERSION, TestInfo, TestRule, Usage, UsageEvent};
use axum::http::HeaderMap;
use serde_json::{Value, json};
use tracing::{debug, warn};

use crate::{AppState, forward_headers, now_ms, sse};

/// Longest a copied call may take.
const COPY_TIMEOUT: Duration = Duration::from_secs(120);

/// Tests that have had all their calls, so we stop asking.
#[derive(Clone, Default)]
pub struct Finished(Arc<Mutex<HashSet<String>>>);

impl Finished {
    fn has(&self, id: &str) -> bool {
        self.0.lock().is_ok_and(|s| s.contains(id))
    }
    fn add(&self, id: &str) {
        if let Ok(mut s) = self.0.lock() {
            s.insert(id.to_string());
        }
    }
}

/// The request with the test's settings. Not streamed: nobody reads it live.
fn variant(body: &Value, rule: &TestRule) -> Value {
    let mut v = body.clone();
    v["model"] = json!(rule.model);
    if let Some(max) = rule.max_tokens {
        let key = if v.get("max_completion_tokens").is_some() { "max_completion_tokens" } else { "max_tokens" };
        let own = v.get(key).and_then(Value::as_u64).unwrap_or(u64::MAX);
        v[key] = json!(max.min(own));
    }
    if let Some(o) = v.as_object_mut() {
        o.remove("stream");
        o.remove("stream_options");
    }
    v
}

/// Whether this call is in the sample. Event ids are random, so this is a fair draw.
fn drawn(event_id: &str, one_in: u64) -> bool {
    one_in <= 1 || uuid::Uuid::parse_str(event_id).is_ok_and(|id| id.as_u128() % u128::from(one_in) == 0)
}

/// Asks our platform for one of the test's calls. Counted there, so all copies
/// of the proxy together never go over the owner's number.
async fn claim(state: &AppState, id: &str) -> bool {
    let Some(base) = state.cfg.rules_url.strip_suffix("/v1/rules") else { return false };
    let sent = state
        .http
        .post(format!("{base}/v1/tests/claim"))
        .header("x-api-key", &state.cfg.api_key)
        .json(&json!({"tenant": state.cfg.tenant_id, "test_id": id}))
        .timeout(Duration::from_secs(3))
        .send()
        .await;
    match sent {
        Ok(r) if r.status().is_success() => {
            r.json::<Value>().await.is_ok_and(|v| v["go"] == json!(true)) || {
                state.finished_tests.add(id);
                false
            }
        }
        _ => false, // platform unreachable: simply no copy this time
    }
}

pub struct Original {
    pub event_id: String,
    pub app: String,
    pub end_user: Option<String>,
}

/// Starts the copy in the background, if this call should have one.
pub fn start(
    state: &AppState,
    rule: &TestRule,
    body: &Value,
    headers: &HeaderMap,
    original: Original,
) -> Option<tokio::task::JoinHandle<()>> {
    if state.finished_tests.has(&rule.id) || body["model"] != json!(rule.from) || !drawn(&original.event_id, rule.one_in) {
        return None;
    }
    let (state, rule) = (state.clone(), rule.clone());
    let (body, headers) = (variant(body, &rule), forward_headers(headers));
    let busy = state.after.work();
    Some(tokio::spawn(async move {
        let _until_measured = busy;
        if !claim(&state, &rule.id).await {
            return;
        }
        let (started, ts_ms) = (Instant::now(), now_ms());
        let url = format!("{}/chat/completions", state.cfg.upstream_base.trim_end_matches('/'));
        let sent = state.http.post(&url).headers(headers).json(&body).timeout(COPY_TIMEOUT).send().await;
        // `worked`: the provider took the call on, so it may charge for it.
        let (status, worked, answer) = match sent {
            Ok(r) => {
                let status = r.status().as_u16();
                match r.json::<Value>().await {
                    Ok(v) => (status, status < 400, Some(v)),
                    Err(_) => (if status < 400 { 502 } else { status }, status < 400, None),
                }
            }
            Err(e) => {
                warn!(error = %e, "copied call failed");
                (502, !e.is_connect(), None)
            }
        };
        let usage = answer.as_ref().and_then(|v| v.get("usage")).and_then(Usage::from_openai);
        debug!(test = %rule.id, status, "copied call measured");
        state
            .events
            .send(UsageEvent {
                event_id: uuid::Uuid::new_v4().to_string(),
                tenant_id: state.cfg.tenant_id.clone(),
                app: original.app,
                version: TEST_VERSION.into(),
                end_user: original.end_user,
                provider: state.cfg.provider.clone(),
                model: rule.model,
                usage: usage.unwrap_or_default(),
                usage_missing: worked && usage.is_none(),
                latency_ms: started.elapsed().as_millis() as u64,
                status,
                ts_ms,
                finish_reason: answer.as_ref().and_then(sse::finish_reason),
                test: Some(TestInfo { id: rule.id, copy_of: original.event_id, from: rule.max_tokens.is_none().then_some(rule.from) }),
                ..Default::default()
            })
            .await;
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(max_tokens: Option<u64>) -> TestRule {
        TestRule { id: "t".into(), from: "big".into(), model: "small".into(), max_tokens, one_in: 1 }
    }

    #[test]
    fn the_sample_is_spread_out() {
        let hits = (0..10_000).filter(|_| drawn(&uuid::Uuid::new_v4().to_string(), 20)).count();
        assert!((350..650).contains(&hits), "about 1 in 20, got {hits}");
        assert!(drawn("any", 0) && drawn("any", 1));
    }

    #[test]
    fn the_copy_changes_only_what_is_tested() {
        let body = json!({"model": "big", "stream": true, "stream_options": {"include_usage": true}, "messages": [1], "max_tokens": 500});
        assert_eq!(variant(&body, &rule(None)), json!({"model": "small", "messages": [1], "max_tokens": 500}));
        assert_eq!(variant(&body, &rule(Some(100)))["max_tokens"], 100);
        // Never asks for more than the app itself did.
        assert_eq!(variant(&body, &rule(Some(900)))["max_tokens"], 500);
        let newer = json!({"model": "big", "max_completion_tokens": 500});
        assert_eq!(variant(&newer, &rule(Some(100))), json!({"model": "small", "max_completion_tokens": 100}));
    }
}
