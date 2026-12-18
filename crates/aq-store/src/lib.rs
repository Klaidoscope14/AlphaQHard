//! DynamoDB helpers shared by the ingestion and cost services.
//!
//! Set `DYNAMODB_ENDPOINT` (e.g. http://127.0.0.1:8000) to use DynamoDB Local;
//! leave it unset to use real DynamoDB in `AWS_REGION` (default ap-south-1).

pub mod keys;
pub mod lease;
pub mod prices;
pub mod runtime;
pub mod tenants;

use std::collections::HashMap;

use aq_types::{ConversationInfo, LoopInfo, TestInfo, Usage, UsageEvent};
use aws_sdk_dynamodb::types::AttributeValue;

/// Raw usage events. Key: `pk` = tenant id, `sk` = `{ts_ms:013}#{event_id}`.
/// Has a stream (NEW_IMAGE) that the cost service reads.
pub const USAGE_EVENTS: &str = "usage_events";
/// Per-minute cost totals. Key: `pk` = tenant id,
/// `sk` = `MIN#{minute:010}#{app}#{version}#{model}`.
pub const COST_BY_MINUTE: &str = "cost_by_minute";

/// Loops found (`sk` = `LOOP#{id}`) and the owner's loop settings (`sk` = `SET#{app}`).
pub const LOOPS: &str = "loops";
/// Cost tests. Key: `pk` = tenant id, `sk` = `TEST#{id}`.
pub const COST_TESTS: &str = "cost_tests";
/// Who changed what, newest last. `sk` = `{ts_ms:013}#{id}`.
pub const CHANGES: &str = "changes";

/// Raw usage events are deleted by DynamoDB after this long; the per-minute
/// totals are kept.
const EVENT_KEEP_DAYS: u64 = 90;

async fn sdk_config() -> aws_config::SdkConfig {
    let region = std::env::var("AWS_REGION").unwrap_or_else(|_| "ap-south-1".into());
    let mut loader = aws_config::defaults(aws_config::BehaviorVersion::latest())
        .region(aws_config::Region::new(region));
    if let Ok(endpoint) = std::env::var("DYNAMODB_ENDPOINT") {
        loader = loader.endpoint_url(endpoint);
    }
    loader.load().await
}

pub async fn dynamodb() -> aws_sdk_dynamodb::Client {
    aws_sdk_dynamodb::Client::new(&sdk_config().await)
}

pub async fn dynamodb_streams() -> aws_sdk_dynamodbstreams::Client {
    aws_sdk_dynamodbstreams::Client::new(&sdk_config().await)
}

/// Sort key for a usage event: time first, so newest-first queries work.
pub fn event_sort_key(ev: &UsageEvent) -> String {
    format!("{:013}#{}", ev.ts_ms, ev.event_id)
}

fn s(v: &str) -> AttributeValue {
    AttributeValue::S(v.to_string())
}
fn n(v: u64) -> AttributeValue {
    AttributeValue::N(v.to_string())
}

pub fn event_to_item(ev: &UsageEvent) -> HashMap<String, AttributeValue> {
    let mut item = HashMap::from([
        ("pk".into(), s(&ev.tenant_id)),
        ("sk".into(), s(&event_sort_key(ev))),
        ("event_id".into(), s(&ev.event_id)),
        ("app".into(), s(&ev.app)),
        ("version".into(), s(&ev.version)),
        ("provider".into(), s(&ev.provider)),
        ("model".into(), s(&ev.model)),
        ("input_tokens".into(), n(ev.usage.input_tokens)),
        ("output_tokens".into(), n(ev.usage.output_tokens)),
        ("reasoning_tokens".into(), n(ev.usage.reasoning_tokens)),
        ("cached_tokens".into(), n(ev.usage.cached_tokens)),
        ("latency_ms".into(), n(ev.latency_ms)),
        ("status".into(), n(ev.status as u64)),
        ("streamed".into(), AttributeValue::Bool(ev.streamed)),
        ("ts_ms".into(), n(ev.ts_ms)),
        ("ttl".into(), n(ev.ts_ms / 1000 + EVENT_KEEP_DAYS * 86_400)),
    ]);
    if let Some(u) = &ev.end_user {
        item.insert("end_user".into(), s(u));
    }
    if let Some(f) = &ev.finish_reason {
        item.insert("finish_reason".into(), s(f));
    }
    if let Some(m) = &ev.switched_from {
        item.insert("switched_from".into(), s(m));
    }
    if ev.usage_missing {
        item.insert("usage_missing".into(), AttributeValue::Bool(true));
    }
    if let Some(l) = &ev.loop_info {
        item.insert("loop_id".into(), s(&l.id));
        item.insert("loop_tool".into(), s(&l.tool));
        item.insert("loop_repeats".into(), n(l.repeats.into()));
        item.insert("loop_cut".into(), AttributeValue::Bool(l.cut));
    }
    if let Some(t) = &ev.test {
        item.insert("test_id".into(), s(&t.id));
        item.insert("copy_of".into(), s(&t.copy_of));
        if let Some(m) = &t.from {
            item.insert("test_from".into(), s(m));
        }
    }
    if let Some(c) = &ev.conversation {
        item.insert("conversation".into(), s(&c.id));
        item.insert("step".into(), n(c.step.into()));
    }
    item
}

/// Reads a usage event back from a table item. `None` if a field is missing.
pub fn item_to_event(item: &HashMap<String, AttributeValue>) -> Option<UsageEvent> {
    let get_s = |k: &str| item.get(k)?.as_s().ok().cloned();
    let get_n = |k: &str| item.get(k)?.as_n().ok()?.parse::<u64>().ok();
    Some(UsageEvent {
        event_id: get_s("event_id")?,
        tenant_id: get_s("pk")?,
        app: get_s("app")?,
        version: get_s("version")?,
        end_user: get_s("end_user"),
        provider: get_s("provider")?,
        model: get_s("model")?,
        usage: Usage {
            input_tokens: get_n("input_tokens")?,
            output_tokens: get_n("output_tokens")?,
            reasoning_tokens: get_n("reasoning_tokens").unwrap_or(0),
            cached_tokens: get_n("cached_tokens").unwrap_or(0),
        },
        switched_from: get_s("switched_from"),
        usage_missing: item.get("usage_missing").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
        latency_ms: get_n("latency_ms").unwrap_or(0),
        status: get_n("status").unwrap_or(0) as u16,
        streamed: item.get("streamed").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
        ts_ms: get_n("ts_ms")?,
        finish_reason: get_s("finish_reason"),
        loop_info: get_s("loop_id").map(|id| LoopInfo {
            id,
            tool: get_s("loop_tool").unwrap_or_default(),
            repeats: get_n("loop_repeats").unwrap_or(0) as u32,
            cut: item.get("loop_cut").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
        }),
        test: get_s("test_id").map(|id| TestInfo { id, copy_of: get_s("copy_of").unwrap_or_default(), from: get_s("test_from") }),
        conversation: get_s("conversation").map(|id| ConversationInfo { id, step: get_n("step").unwrap_or(0) as u32 }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_round_trips_through_an_item() {
        let ev = UsageEvent {
            event_id: "e1".into(),
            tenant_id: "t1".into(),
            app: "bot".into(),
            version: "v2".into(),
            end_user: Some("u9".into()),
            provider: "hive".into(),
            model: "m".into(),
            usage: Usage { input_tokens: 38, output_tokens: 18, reasoning_tokens: 13, cached_tokens: 2 },
            switched_from: Some("big".into()),
            usage_missing: true,
            latency_ms: 1490,
            status: 200,
            streamed: true,
            ts_ms: 1_766_000_000_000,
            finish_reason: Some("length".into()),
            loop_info: Some(LoopInfo { id: "ab".into(), tool: "lookup".into(), repeats: 3, cut: true }),
            test: Some(TestInfo { id: "t".into(), copy_of: "e0".into(), from: Some("big".into()) }),
            conversation: Some(ConversationInfo { id: "c1".into(), step: 2 }),
        };
        assert_eq!(item_to_event(&event_to_item(&ev)), Some(ev));
    }
}
