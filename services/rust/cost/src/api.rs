//! Cost API: what the dashboard shows.

use std::collections::{BTreeMap, HashMap};
use std::time::{SystemTime, UNIX_EPOCH};

use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tracing::warn;

#[derive(Clone)]
pub struct ApiState {
    pub db: Client,
    /// Minutes east of UTC that "today" is measured in (India: 330).
    pub tz_offset_min: i64,
}

pub fn router(state: ApiState) -> Router {
    Router::new()
        .route("/v1/costs", get(costs))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(state)
}

#[derive(Deserialize)]
struct Params {
    tenant: Option<String>,
}

#[derive(Serialize, Default, Debug, Clone, Copy)]
pub struct Totals {
    pub cost_usd: f64,
    pub requests: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub unpriced_requests: u64,
}

#[derive(Serialize)]
struct Labelled {
    label: String,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize)]
struct MinutePoint {
    minute_ms: u64,
    cost_usd: f64,
    requests: u64,
}

#[derive(Serialize)]
struct Recent {
    ts_ms: u64,
    app: String,
    version: String,
    end_user: Option<String>,
    model: String,
    input_tokens: u64,
    output_tokens: u64,
    /// Set once the cost service has priced the event; `None` while waiting
    /// or when the model has no known price (see `priced`).
    cost_usd: Option<f64>,
    costed: bool,
    priced: bool,
    latency_ms: u64,
    status: u64,
}

#[derive(Serialize)]
struct Summary {
    tenant: String,
    generated_ms: u64,
    today: Totals,
    last_hour: Totals,
    per_minute: Vec<MinutePoint>,
    by_model: Vec<Labelled>,
    by_version: Vec<Labelled>,
    recent: Vec<Recent>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn num(item: &HashMap<String, AttributeValue>, k: &str) -> u64 {
    item.get(k).and_then(|v| v.as_n().ok()).and_then(|n| n.parse().ok()).unwrap_or(0)
}
fn text(item: &HashMap<String, AttributeValue>, k: &str) -> String {
    item.get(k).and_then(|v| v.as_s().ok()).cloned().unwrap_or_default()
}
fn usd(nusd: u64) -> f64 {
    nusd as f64 / 1e9
}

impl Totals {
    fn add(&mut self, item: &HashMap<String, AttributeValue>) {
        self.cost_usd += usd(num(item, "cost_nusd"));
        self.requests += num(item, "requests");
        self.input_tokens += num(item, "input_tokens");
        self.output_tokens += num(item, "output_tokens");
        self.unpriced_requests += num(item, "unpriced");
    }
}

/// Start of "today" as a Unix minute, in the given time zone.
pub fn today_start_minute(now_minute: i64, tz_offset_min: i64) -> i64 {
    (now_minute + tz_offset_min).div_euclid(1440) * 1440 - tz_offset_min
}

async fn costs(State(state): State<ApiState>, Query(p): Query<Params>) -> Response {
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    match summary(&state, &tenant).await {
        Ok(s) => Json(s).into_response(),
        Err(e) => {
            warn!(error = %e, "cost summary failed");
            (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({"error": "cost data unavailable"}))).into_response()
        }
    }
}

async fn summary(state: &ApiState, tenant: &str) -> anyhow::Result<Summary> {
    let now = now_ms();
    let now_min = (now / 60_000) as i64;
    let start_min = today_start_minute(now_min, state.tz_offset_min).min(now_min - 59);

    // Every per-minute row from the start of today (or the last hour, if earlier).
    let mut rows = Vec::new();
    let mut next: Option<HashMap<String, AttributeValue>> = None;
    loop {
        let out = state
            .db
            .query()
            .table_name(aq_store::COST_BY_MINUTE)
            .key_condition_expression("pk = :pk AND sk BETWEEN :a AND :b")
            .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
            .expression_attribute_values(":a", AttributeValue::S(format!("MIN#{start_min:010}")))
            .expression_attribute_values(":b", AttributeValue::S(format!("MIN#{:010}~", now_min + 1)))
            .set_exclusive_start_key(next)
            .send()
            .await?;
        rows.extend(out.items().iter().cloned());
        next = out.last_evaluated_key().cloned();
        if next.is_none() {
            break;
        }
    }

    let today_min = today_start_minute(now_min, state.tz_offset_min);
    let (mut today, mut last_hour) = (Totals::default(), Totals::default());
    let mut minutes: BTreeMap<i64, (u64, u64)> = ((now_min - 59)..=now_min).map(|m| (m, (0, 0))).collect();
    let mut by_model: BTreeMap<String, Totals> = BTreeMap::new();
    let mut by_version: BTreeMap<String, Totals> = BTreeMap::new();
    for row in &rows {
        let minute = num(row, "minute") as i64;
        if minute >= today_min {
            today.add(row);
            by_model.entry(text(row, "model")).or_default().add(row);
            by_version.entry(format!("{} {}", text(row, "app"), text(row, "version"))).or_default().add(row);
        }
        if minute > now_min - 60 {
            last_hour.add(row);
            if let Some(slot) = minutes.get_mut(&minute) {
                slot.0 += num(row, "cost_nusd");
                slot.1 += num(row, "requests");
            }
        }
    }

    let recent_out = state
        .db
        .query()
        .table_name(aq_store::USAGE_EVENTS)
        .key_condition_expression("pk = :pk")
        .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
        .scan_index_forward(false)
        .limit(20)
        .send()
        .await?;
    let recent = recent_out
        .items()
        .iter()
        .map(|it| Recent {
            ts_ms: num(it, "ts_ms"),
            app: text(it, "app"),
            version: text(it, "version"),
            end_user: it.get("end_user").and_then(|v| v.as_s().ok()).cloned(),
            model: text(it, "model"),
            input_tokens: num(it, "input_tokens"),
            output_tokens: num(it, "output_tokens"),
            cost_usd: match (it.get("costed"), it.get("priced").and_then(|v| v.as_bool().ok())) {
                (Some(_), Some(true)) => Some(usd(num(it, "cost_nusd"))),
                _ => None,
            },
            costed: it.contains_key("costed"),
            priced: it.get("priced").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
            latency_ms: num(it, "latency_ms"),
            status: num(it, "status"),
        })
        .collect();

    let labelled = |m: BTreeMap<String, Totals>| {
        let mut v: Vec<Labelled> = m.into_iter().map(|(label, totals)| Labelled { label, totals }).collect();
        v.sort_by(|a, b| b.totals.cost_usd.total_cmp(&a.totals.cost_usd));
        v
    };
    Ok(Summary {
        tenant: tenant.into(),
        generated_ms: now,
        today,
        last_hour,
        per_minute: minutes
            .into_iter()
            .map(|(m, (c, r))| MinutePoint { minute_ms: m as u64 * 60_000, cost_usd: usd(c), requests: r })
            .collect(),
        by_model: labelled(by_model),
        by_version: labelled(by_version),
        recent,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn today_starts_at_local_midnight() {
        // 2026-12-18 03:00 IST = 2026-12-17 21:30 UTC.
        let now_min = 1_797_543_000 / 60; // 2026-12-17T21:30:00Z in minutes
        let start = today_start_minute(now_min, 330);
        // Local midnight IST 2026-12-18 00:00 = 2026-12-17 18:30 UTC.
        assert_eq!(start, 1_797_532_200 / 60);
    }
}
