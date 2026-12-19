//! Ingestion service: accepts batches of usage events from proxies, checks
//! them, and stores each one exactly once in the `usage_events` table.

use aq_store::keys::{Caller, KeyRing};
use aq_types::{EventBatch, IngestResult, MAX_LABEL, UsageEvent, label_ok};
use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::error::SdkError;
use aws_sdk_dynamodb::operation::put_item::PutItemError;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::stream::{self, StreamExt};
use serde_json::json;
use tracing::{info, warn};

/// Largest batch accepted in one call.
const MAX_BATCH: usize = 500;
/// Events of one batch stored at the same time. Each write is conditional on
/// its own, so the order does not matter (found by the synthetic load test:
/// one at a time capped ingestion at about 80 events a second).
const PARALLEL_WRITES: usize = 16;
/// Sanity limit on tokens in one request; anything above is treated as bad data.
const MAX_TOKENS: u64 = 50_000_000;
/// How far ahead of our clock a call may be dated (the caller's clock may run fast).
const MAX_AHEAD_MS: u64 = 2 * 60_000;
/// Calls older than this would expire as they are stored (usage events are kept 90 days).
const MAX_AGE_MS: u64 = 90 * 86_400_000;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

#[derive(Clone)]
pub struct AppState {
    pub db: Client,
    pub keys: KeyRing,
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/v1/events", post(ingest))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(state)
}

/// Why an event is refused, or `None` if it is fine. `now_ms`: our clock.
pub fn problem(ev: &UsageEvent, now_ms: u64) -> Option<&'static str> {
    if ev.event_id.is_empty() || ev.event_id.len() > 64 {
        return Some("bad event_id");
    }
    if ev.tenant_id.is_empty() || ev.app.is_empty() || ev.version.is_empty() || ev.model.is_empty() {
        return Some("missing tenant, app, version or model");
    }
    if ![&ev.tenant_id, &ev.app, &ev.version, &ev.model].into_iter().all(|v| label_ok(v)) {
        return Some("label too long or contains '#'");
    }
    if ev.usage.input_tokens > MAX_TOKENS || ev.usage.output_tokens > MAX_TOKENS {
        return Some("token count out of range");
    }
    // These become parts of database keys, or are shown to the owner.
    let odd = |v: &str, max: usize| v.is_empty() || v.len() > max || v.contains('#');
    if ev.loop_info.as_ref().is_some_and(|l| odd(&l.id, 64) || l.tool.len() > 400)
        || ev.test.as_ref().is_some_and(|t| odd(&t.id, 64) || odd(&t.copy_of, 64) || t.from.as_ref().is_some_and(|m| odd(m, MAX_LABEL)))
        || ev.conversation.as_ref().is_some_and(|c| odd(&c.id, 64))
        || ev.switched_from.as_ref().is_some_and(|m| odd(m, MAX_LABEL))
    {
        return Some("bad loop, test or conversation details");
    }
    if ev.ts_ms == 0 {
        return Some("missing timestamp");
    }
    // Found by the seeded edge cases: a call dated in the future was counted in
    // a minute that had not happened yet.
    if ev.ts_ms > now_ms + MAX_AHEAD_MS {
        return Some("timestamp is in the future");
    }
    if ev.ts_ms + MAX_AGE_MS < now_ms {
        return Some("timestamp is older than 90 days");
    }
    None
}

async fn ingest(State(state): State<AppState>, headers: HeaderMap, Json(mut batch): Json<EventBatch>) -> Response {
    let caller = state.keys.identify(headers.get("x-api-key").and_then(|v| v.to_str().ok())).await;
    match caller {
        Caller::Unknown | Caller::Revoked => return (StatusCode::UNAUTHORIZED, Json(json!({"error": "bad api key"}))).into_response(),
        Caller::Unavailable => {
            return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": "try again"}))).into_response();
        }
        Caller::Internal | Caller::Tenant(_) => {}
    }
    if batch.events.len() > MAX_BATCH {
        return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({"error": "batch too large"}))).into_response();
    }

    let mut result = IngestResult::default();
    let now = now_ms();
    let mut good = Vec::with_capacity(batch.events.len());
    for ev in &mut batch.events {
        // An event that fills a whole table row could not be counted later.
        ev.shorten();
    }
    for ev in &batch.events {
        // A customer's key can only report that customer's usage.
        let why = problem(ev, now).or((!caller.may_act_for(&ev.tenant_id)).then_some("key belongs to another customer"));
        match why {
            Some(why) => {
                // Their text: kept short, and line breaks are written as \n.
                warn!(event_id = ?aq_types::clip(&ev.event_id, 64), why, "rejected event");
                result.rejected += 1;
            }
            None => good.push(ev),
        }
    }
    let items: Vec<_> = good.into_iter().map(aq_store::event_to_item).collect();
    let mut puts = stream::iter(items)
        .map(|item| {
            let db = state.db.clone();
            async move {
                db.put_item()
                    .table_name(aq_store::USAGE_EVENTS)
                    .set_item(Some(item))
                    // Store each event once, even if the proxy sends it again.
                    .condition_expression("attribute_not_exists(pk)")
                    .send()
                    .await
            }
        })
        .buffer_unordered(PARALLEL_WRITES);
    while let Some(put) = puts.next().await {
        match put {
            Ok(_) => result.accepted += 1,
            Err(SdkError::ServiceError(e)) if matches!(e.err(), PutItemError::ConditionalCheckFailedException(_)) => {
                result.duplicates += 1
            }
            Err(e) => {
                // Tell the proxy to retry the whole batch; duplicates are ignored next time.
                warn!(error = %aws_sdk_dynamodb::error::DisplayErrorContext(&e), "could not store event");
                return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": "storage unavailable"}))).into_response();
            }
        }
    }
    info!(accepted = result.accepted, duplicates = result.duplicates, rejected = result.rejected, "batch stored");
    Json(result).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use aq_types::Usage;

    const NOW: u64 = 1_800_000_000_000;

    fn ev() -> UsageEvent {
        UsageEvent {
            event_id: "e1".into(),
            tenant_id: "t".into(),
            app: "a".into(),
            version: "v".into(),
            end_user: None,
            provider: "hive".into(),
            model: "m".into(),
            usage: Usage::default(),
            latency_ms: 1,
            status: 200,
            streamed: false,
            ts_ms: NOW,
            ..Default::default()
        }
    }

    #[test]
    fn good_event_passes() {
        assert_eq!(problem(&ev(), NOW), None);
    }

    #[test]
    fn bad_events_are_refused() {
        let mut e = ev();
        e.model = String::new();
        assert!(problem(&e, NOW).is_some());
        let mut e = ev();
        e.app = "a#b".into();
        assert!(problem(&e, NOW).is_some());
        let mut e = ev();
        e.usage.output_tokens = MAX_TOKENS + 1;
        assert!(problem(&e, NOW).is_some());
    }

    #[test]
    fn timestamps_must_be_plausible() {
        let at = |ts_ms: u64| problem(&UsageEvent { ts_ms, ..ev() }, NOW);
        assert_eq!(at(NOW + MAX_AHEAD_MS), None, "a fast clock is allowed for");
        assert_eq!(at(NOW + MAX_AHEAD_MS + 1), Some("timestamp is in the future"));
        assert_eq!(at(NOW - 3 * 86_400_000), None, "late calls (a proxy catching up) are fine");
        assert_eq!(at(NOW - MAX_AGE_MS), None);
        assert_eq!(at(NOW - MAX_AGE_MS - 1), Some("timestamp is older than 90 days"));
        assert_eq!(at(0), Some("missing timestamp"));
    }
}
