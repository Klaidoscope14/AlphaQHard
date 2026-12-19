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

use crate::days::fresh_from;

#[derive(Clone)]
pub struct ApiState {
    pub db: Client,
    /// Internal API key every caller must send in `x-api-key`.
    pub api_key: std::sync::Arc<String>,
    pub prices: aq_store::prices::PriceBook,
    pub days: crate::days::Days,
    /// Minutes east of UTC that "today" is measured in (India: 330).
    pub tz_offset_min: i64,
}

pub fn router(state: ApiState) -> Router {
    let key = state.api_key.clone();
    Router::new()
        .route("/v1/costs", get(costs))
        // Internal: spend so far per app, read by the limit service.
        .route("/v1/spend", get(spend))
        // Internal: for the AI/ML layer.
        .route("/v1/series", get(crate::analytics::series))
        .route("/v1/requests", get(crate::analytics::requests))
        .route("/v1/test-result", get(crate::trials::result))
        .route("/v1/savings", get(crate::savings::savings))
        .route("/v1/switch-result", get(crate::savings::switch_result))
        .route("/v1/suggested-budgets", get(crate::savings::suggested_budgets))
        .route("/v1/switch-counts", get(crate::analytics::switch_counts))
        .route("/v1/forecast", get(crate::analytics::forecast))
        .layer(axum::middleware::from_fn(move |req: axum::extract::Request, next: axum::middleware::Next| {
            let key = key.clone();
            async move {
                let ok = req.headers().get("x-api-key").and_then(|v| v.to_str().ok()) == Some(key.as_str());
                if ok { next.run(req).await } else { (StatusCode::UNAUTHORIZED, "bad api key").into_response() }
            }
        }))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(state)
}

#[derive(Deserialize)]
pub struct Params {
    pub tenant: Option<String>,
}

#[derive(Serialize, Default, Debug, Clone, Copy)]
pub struct Totals {
    pub cost_usd: f64,
    pub requests: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub unpriced_requests: u64,
    /// Calls whose tokens the provider never reported; their cost is missing above.
    pub unmeasured_requests: u64,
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
    /// Set once the cost service has priced the event; `None` while waiting,
    /// when the model has no known price, or when its usage is missing.
    cost_usd: Option<f64>,
    costed: bool,
    priced: bool,
    usage_missing: bool,
    latency_ms: u64,
    status: u64,
    /// "aq_budget_reached" marks a call refused by a budget rule.
    finish_reason: Option<String>,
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

pub(crate) fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub(crate) fn num(item: &HashMap<String, AttributeValue>, k: &str) -> u64 {
    item.get(k).and_then(|v| v.as_n().ok()).and_then(|n| n.parse().ok()).unwrap_or(0)
}
pub(crate) fn text(item: &HashMap<String, AttributeValue>, k: &str) -> String {
    item.get(k).and_then(|v| v.as_s().ok()).cloned().unwrap_or_default()
}
pub(crate) fn usd(nusd: u64) -> f64 {
    nusd as f64 / 1e9
}

impl Totals {
    fn add(&mut self, item: &HashMap<String, AttributeValue>) {
        self.cost_usd += usd(num(item, "cost_nusd"));
        self.requests += num(item, "requests");
        self.input_tokens += num(item, "input_tokens");
        self.output_tokens += num(item, "output_tokens");
        self.unpriced_requests += num(item, "unpriced");
        self.unmeasured_requests += num(item, "unmeasured");
    }
}

/// All per-minute total rows for a tenant between two Unix minutes.
pub(crate) async fn minute_rows(
    db: &Client,
    tenant: &str,
    from_min: i64,
    to_min: i64,
) -> anyhow::Result<Vec<HashMap<String, AttributeValue>>> {
    let mut rows = Vec::new();
    let mut next: Option<HashMap<String, AttributeValue>> = None;
    loop {
        let out = db
            .query()
            .table_name(aq_store::COST_BY_MINUTE)
            .key_condition_expression("pk = :pk AND sk BETWEEN :a AND :b")
            .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
            .expression_attribute_values(":a", AttributeValue::S(format!("MIN#{from_min:010}")))
            .expression_attribute_values(":b", AttributeValue::S(format!("MIN#{:010}~", to_min + 1)))
            .set_exclusive_start_key(next)
            .send()
            .await?;
        rows.extend(out.items().iter().cloned());
        next = out.last_evaluated_key().cloned();
        if next.is_none() {
            return Ok(rows);
        }
    }
}

#[derive(Serialize, Default)]
struct AppSpend {
    app: String,
    day_nusd: u64,
    month_nusd: u64,
    /// Requests whose model has no price, so their cost is missing above.
    unpriced_requests: u64,
    /// Models used today, most expensive first.
    models_today: Vec<ModelSpend>,
}

#[derive(Serialize, Default, Clone)]
struct ModelSpend {
    model: String,
    day_nusd: u64,
    requests: u64,
    unpriced: u64,
}

#[derive(Serialize)]
struct Spend {
    tenant: String,
    generated_ms: u64,
    day_start_ms: u64,
    month_start_ms: u64,
    apps: Vec<AppSpend>,
}

async fn spend(State(state): State<ApiState>, Query(p): Query<Params>) -> Response {
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    let now = now_ms();
    let now_min = (now / 60_000) as i64;
    let day_min = today_start_minute(now_min, state.tz_offset_min);
    let month_min = month_start_minute(now_min, state.tz_offset_min);
    let fresh = fresh_from(day_min, now_min, month_min);
    let read = async {
        anyhow::Ok((state.days.totals(&state.db, &tenant, month_min, fresh).await?, minute_rows(&state.db, &tenant, fresh, now_min).await?))
    };
    match read.await {
        Ok((finished, rows)) => {
            let mut apps: BTreeMap<String, AppSpend> = BTreeMap::new();
            for (app, t) in finished.iter().flat_map(|(_, apps)| apps.iter()) {
                apps.entry(app.clone()).or_insert_with(|| AppSpend { app: app.clone(), ..Default::default() }).month_nusd += t.cost_nusd;
            }
            for row in &rows {
                let app = text(row, "app");
                let entry = apps.entry(app.clone()).or_insert_with(|| AppSpend { app, ..Default::default() });
                let cost = num(row, "cost_nusd");
                entry.month_nusd += cost;
                if num(row, "minute") as i64 >= day_min {
                    entry.day_nusd += cost;
                    entry.unpriced_requests += num(row, "unpriced");
                    let model = text(row, "model");
                    match entry.models_today.iter_mut().find(|m| m.model == model) {
                        Some(m) => {
                            m.day_nusd += cost;
                            m.requests += num(row, "requests");
                            m.unpriced += num(row, "unpriced");
                        }
                        None => entry.models_today.push(ModelSpend {
                            model,
                            day_nusd: cost,
                            requests: num(row, "requests"),
                            unpriced: num(row, "unpriced"),
                        }),
                    }
                }
            }
            for a in apps.values_mut() {
                a.models_today.sort_by(|x, y| y.day_nusd.cmp(&x.day_nusd).then(y.requests.cmp(&x.requests)));
            }
            Json(Spend {
                tenant,
                generated_ms: now,
                day_start_ms: day_min as u64 * 60_000,
                month_start_ms: month_min as u64 * 60_000,
                apps: apps.into_values().collect(),
            })
            .into_response()
        }
        Err(e) => {
            warn!(error = %e, "spend query failed");
            (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({"error": "spend unavailable"}))).into_response()
        }
    }
}

/// Days since 1970-01-01 for a calendar date (proleptic Gregorian).
pub(crate) fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Calendar (year, month) for days since 1970-01-01.
pub(crate) fn year_month_from_days(z: i64) -> (i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m)
}

/// Start of the current calendar month as a Unix minute, in the given time zone.
pub fn month_start_minute(now_minute: i64, tz_offset_min: i64) -> i64 {
    let local_day = (now_minute + tz_offset_min).div_euclid(1440);
    let (y, m) = year_month_from_days(local_day);
    days_from_civil(y, m, 1) * 1440 - tz_offset_min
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
    let rows = minute_rows(&state.db, tenant, start_min, now_min).await?;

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
            usage_missing: it.contains_key("usage_missing"),
            latency_ms: num(it, "latency_ms"),
            status: num(it, "status"),
            finish_reason: it.get("finish_reason").and_then(|v| v.as_s().ok()).cloned(),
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

    #[test]
    fn month_starts_on_the_first_at_local_midnight() {
        // 2026-12-17 21:30 UTC is 18 Dec in India; the month began 1 Dec 00:00 IST
        // = 2026-11-30 18:30 UTC = 1_796_063_400 s.
        assert_eq!(month_start_minute(1_797_543_000 / 60, 330), 1_796_063_400 / 60);
        // Unaffected by time zone at UTC.
        assert_eq!(month_start_minute(1_797_543_000 / 60, 0), 1_796_083_200 / 60);
    }
}
