//! Ingestion service: accepts batches of usage events from proxies, checks
//! them, and stores each one exactly once in the `usage_events` table.

use aq_store::keys::{Caller, KeyRing};
use aq_types::{EventBatch, IngestResult, UsageEvent};
use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::error::SdkError;
use aws_sdk_dynamodb::operation::put_item::PutItemError;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::json;
use tracing::{info, warn};

/// Largest batch accepted in one call.
const MAX_BATCH: usize = 500;
/// Sanity limit on tokens in one request; anything above is treated as bad data.
const MAX_TOKENS: u64 = 50_000_000;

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

/// Why an event is refused, or `None` if it is fine.
pub fn problem(ev: &UsageEvent) -> Option<&'static str> {
    if ev.event_id.is_empty() || ev.event_id.len() > 64 {
        return Some("bad event_id");
    }
    if ev.tenant_id.is_empty() || ev.app.is_empty() || ev.version.is_empty() || ev.model.is_empty() {
        return Some("missing tenant, app, version or model");
    }
    if [ev.tenant_id.as_str(), ev.app.as_str(), ev.version.as_str(), ev.model.as_str()]
        .iter()
        .any(|v| v.len() > 200 || v.contains('#'))
    {
        return Some("label too long or contains '#'");
    }
    if ev.switched_from.as_ref().is_some_and(|m| m.is_empty() || m.len() > 200) {
        return Some("bad switched_from");
    }
    if ev.usage.input_tokens > MAX_TOKENS || ev.usage.output_tokens > MAX_TOKENS {
        return Some("token count out of range");
    }
    // These become parts of database keys, or are shown to the owner.
    let odd = |v: &str, max: usize| v.is_empty() || v.len() > max || v.contains('#');
    if ev.loop_info.as_ref().is_some_and(|l| odd(&l.id, 64) || l.tool.len() > 400)
        || ev.test.as_ref().is_some_and(|t| odd(&t.id, 64) || odd(&t.copy_of, 64) || t.from.as_ref().is_some_and(|m| odd(m, 200)))
    {
        return Some("bad loop or test details");
    }
    if ev.ts_ms == 0 {
        return Some("missing timestamp");
    }
    None
}

async fn ingest(State(state): State<AppState>, headers: HeaderMap, Json(batch): Json<EventBatch>) -> Response {
    let caller = state.keys.identify(headers.get("x-api-key").and_then(|v| v.to_str().ok())).await;
    match caller {
        Caller::Unknown => return (StatusCode::UNAUTHORIZED, Json(json!({"error": "bad api key"}))).into_response(),
        Caller::Unavailable => {
            return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": "try again"}))).into_response();
        }
        Caller::Internal | Caller::Tenant(_) => {}
    }
    if batch.events.len() > MAX_BATCH {
        return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({"error": "batch too large"}))).into_response();
    }

    let mut result = IngestResult::default();
    for ev in &batch.events {
        // A customer's key can only report that customer's usage.
        let why = problem(ev).or((!caller.may_act_for(&ev.tenant_id)).then_some("key belongs to another customer"));
        if let Some(why) = why {
            warn!(event_id = %ev.event_id, why, "rejected event");
            result.rejected += 1;
            continue;
        }
        let put = state
            .db
            .put_item()
            .table_name(aq_store::USAGE_EVENTS)
            .set_item(Some(aq_store::event_to_item(ev)))
            // Store each event once, even if the proxy sends it again.
            .condition_expression("attribute_not_exists(pk)")
            .send()
            .await;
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
            ts_ms: 1,
            ..Default::default()
        }
    }

    #[test]
    fn good_event_passes() {
        assert_eq!(problem(&ev()), None);
    }

    #[test]
    fn bad_events_are_refused() {
        let mut e = ev();
        e.model = String::new();
        assert!(problem(&e).is_some());
        let mut e = ev();
        e.app = "a#b".into();
        assert!(problem(&e).is_some());
        let mut e = ev();
        e.usage.output_tokens = MAX_TOKENS + 1;
        assert!(problem(&e).is_some());
    }
}
