//! Read endpoints for the AI/ML layer: spend per minute (for spike
//! detection), raw requests in a window (for cause analysis), and a
//! month-end forecast. All figures here are exact arithmetic.

use std::collections::{BTreeMap, HashMap};

use aws_sdk_dynamodb::types::AttributeValue;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tracing::warn;

use crate::api::{
    ApiState, days_from_civil, minute_rows, month_start_minute, now_ms, num, text, today_start_minute, usd, year_month_from_days,
};
use crate::days::{DAY, fresh_from};

pub(crate) fn unavailable(what: &str, e: impl std::fmt::Display) -> Response {
    warn!(error = %e, "{what} failed");
    (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": format!("{what} unavailable")}))).into_response()
}

// ---------- spend per minute ----------

#[derive(Deserialize)]
pub struct SeriesQuery {
    tenant: Option<String>,
    minutes: Option<i64>,
}

#[derive(Serialize)]
struct Series {
    /// Unix ms of each minute, oldest first.
    minutes: Vec<u64>,
    /// Per app: cost in USD for each minute (zero when idle).
    apps: BTreeMap<String, Vec<f64>>,
    /// Per app: requests for each minute.
    requests: BTreeMap<String, Vec<u64>>,
}

/// GET /v1/series?tenant=dev&minutes=90 — the last N complete-or-current minutes.
pub async fn series(State(state): State<ApiState>, Query(q): Query<SeriesQuery>) -> Response {
    let tenant = q.tenant.unwrap_or_else(|| "dev".into());
    let n = q.minutes.unwrap_or(90).clamp(5, 24 * 60);
    let now_min = (now_ms() / 60_000) as i64;
    let first = now_min - n + 1;
    let rows = match minute_rows(&state.db, &tenant, first, now_min).await {
        Ok(r) => r,
        Err(e) => return unavailable("series", e),
    };
    let mut apps: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut requests: BTreeMap<String, Vec<u64>> = BTreeMap::new();
    for row in &rows {
        let i = num(row, "minute") as i64 - first;
        if !(0..n).contains(&i) {
            continue;
        }
        let app = text(row, "app");
        apps.entry(app.clone()).or_insert_with(|| vec![0.0; n as usize])[i as usize] += usd(num(row, "cost_nusd"));
        requests.entry(app).or_insert_with(|| vec![0; n as usize])[i as usize] += num(row, "requests");
    }
    let minutes = (first..=now_min).map(|m| m as u64 * 60_000).collect();
    Json(Series { minutes, apps, requests }).into_response()
}

// ---------- raw requests in a window ----------

#[derive(Deserialize)]
pub struct RequestsQuery {
    tenant: Option<String>,
    from_ms: u64,
    to_ms: u64,
    limit: Option<usize>,
    /// If there are more than `limit`, keep the newest instead of the oldest.
    newest: Option<bool>,
}

#[derive(Serialize)]
struct Req {
    ts_ms: u64,
    app: String,
    version: String,
    model: String,
    end_user: Option<String>,
    input_tokens: u64,
    output_tokens: u64,
    cached_tokens: u64,
    cost_usd: f64,
    priced: bool,
    usage_missing: bool,
    status: u64,
    finish_reason: Option<String>,
    /// Time from the proxy receiving the call to the end of the answer.
    latency_ms: u64,
    test_id: Option<String>,
    conversation: Option<String>,
    step: u64,
}

/// GET /v1/requests?tenant=dev&from_ms=..&to_ms=..&limit=5000[&newest=true] — oldest first.
pub async fn requests(State(state): State<ApiState>, Query(q): Query<RequestsQuery>) -> Response {
    let tenant = q.tenant.unwrap_or_else(|| "dev".into());
    let limit = q.limit.unwrap_or(5000).min(20_000);
    let newest = q.newest.unwrap_or(false);
    let mut out: Vec<Req> = Vec::new();
    let mut next: Option<HashMap<String, AttributeValue>> = None;
    loop {
        let page = state
            .db
            .query()
            .table_name(aq_store::USAGE_EVENTS)
            .key_condition_expression("pk = :pk AND sk BETWEEN :a AND :b")
            .expression_attribute_values(":pk", AttributeValue::S(tenant.clone()))
            .expression_attribute_values(":a", AttributeValue::S(format!("{:013}", q.from_ms)))
            .expression_attribute_values(":b", AttributeValue::S(format!("{:013}~", q.to_ms)))
            .scan_index_forward(!newest)
            .set_exclusive_start_key(next)
            .send()
            .await;
        let page = match page {
            Ok(p) => p,
            Err(e) => return unavailable("requests", aws_sdk_dynamodb::error::DisplayErrorContext(e)),
        };
        // Calls that arrived a moment ago have no cost yet; they follow next time.
        for it in page.items().iter().filter(|it| it.contains_key("costed")) {
            out.push(Req {
                ts_ms: num(it, "ts_ms"),
                app: text(it, "app"),
                version: text(it, "version"),
                model: text(it, "model"),
                end_user: it.get("end_user").and_then(|v| v.as_s().ok()).cloned(),
                input_tokens: num(it, "input_tokens"),
                output_tokens: num(it, "output_tokens"),
                cached_tokens: num(it, "cached_tokens"),
                cost_usd: usd(num(it, "cost_nusd")),
                priced: it.get("priced").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
                usage_missing: it.contains_key("usage_missing"),
                status: num(it, "status"),
                finish_reason: it.get("finish_reason").and_then(|v| v.as_s().ok()).cloned(),
                latency_ms: num(it, "latency_ms"),
                test_id: it.get("test_id").and_then(|v| v.as_s().ok()).cloned(),
                conversation: it.get("conversation").and_then(|v| v.as_s().ok()).cloned(),
                step: num(it, "step"),
            });
        }
        next = page.last_evaluated_key().cloned();
        if next.is_none() || out.len() >= limit {
            break;
        }
    }
    out.truncate(limit);
    if newest {
        out.reverse();
    }
    Json(json!({"requests": out, "truncated": out.len() >= limit})).into_response()
}

// ---------- what the owner's choices did this month, in calls ----------
// What a switch saved in money is in `savings::switch_result`: it compares real
// costs, because another model uses different numbers of tokens.

#[derive(Debug, Default, PartialEq, Serialize)]
struct Counts {
    /// Calls that used a model the owner switched to.
    switched_calls: u64,
    /// Calls refused because an agent was stuck. What they would have cost is
    /// not known, so it is not counted as saved.
    loop_calls_refused: u64,
}

fn add_counts(rows: &[HashMap<String, AttributeValue>]) -> Counts {
    rows.iter().fold(Counts::default(), |c, row| Counts {
        switched_calls: c.switched_calls + num(row, "switched"),
        loop_calls_refused: c.loop_calls_refused + num(row, "loop_cuts"),
    })
}

/// GET /v1/switch-counts?tenant=dev — since the start of the month.
pub async fn switch_counts(State(state): State<ApiState>, Query(p): Query<crate::api::Params>) -> Response {
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    let now_min = (now_ms() / 60_000) as i64;
    let from = month_start_minute(now_min, state.tz_offset_min);
    let fresh = fresh_from(today_start_minute(now_min, state.tz_offset_min), now_min, from);
    let read = async {
        anyhow::Ok((state.days.totals(&state.db, &tenant, from, fresh).await?, minute_rows(&state.db, &tenant, fresh, now_min).await?))
    };
    match read.await {
        Ok((finished, rows)) => {
            let mut total = add_counts(&rows);
            for t in finished.iter().flat_map(|(_, apps)| apps.values()) {
                total.switched_calls += t.switched;
                total.loop_calls_refused += t.loop_cuts;
            }
            Json(json!({"since_ms": from * 60_000, "total": total})).into_response()
        }
        Err(e) => unavailable("switch counts", e),
    }
}

// ---------- month-end forecast ----------

/// Start of next calendar month as a Unix minute, in the given time zone.
pub fn next_month_start_minute(now_minute: i64, tz_offset_min: i64) -> i64 {
    let local_day = (now_minute + tz_offset_min).div_euclid(1440);
    let (y, m) = year_month_from_days(local_day);
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    days_from_civil(ny, nm, 1) * 1440 - tz_offset_min
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Forecast {
    pub month_spent_usd: f64,
    /// Spend per day over the lookback window.
    pub daily_rate_usd: f64,
    /// How much history the rate is based on (at most 3 days).
    pub lookback_hours: f64,
    pub days_left: f64,
    pub month_end_usd: f64,
    pub method: &'static str,
}

/// Pure arithmetic: spent so far + daily rate × days left.
pub fn forecast_from(month_spent_nusd: u64, lookback_nusd: u64, lookback_min: i64, minutes_left: i64) -> Forecast {
    let lookback_days = (lookback_min.max(1)) as f64 / 1440.0;
    let daily = usd(lookback_nusd) / lookback_days;
    let days_left = minutes_left.max(0) as f64 / 1440.0;
    Forecast {
        month_spent_usd: usd(month_spent_nusd),
        daily_rate_usd: daily,
        lookback_hours: lookback_min.max(1) as f64 / 60.0,
        days_left,
        month_end_usd: usd(month_spent_nusd) + daily * days_left,
        method: "spent this month + (spend per day over the last 3 days, or since the month began) × days left",
    }
}

/// GET /v1/forecast?tenant=dev — per app and in total.
pub async fn forecast(State(state): State<ApiState>, Query(p): Query<crate::api::Params>) -> Response {
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    let now_min = (now_ms() / 60_000) as i64;
    let month_min = month_start_minute(now_min, state.tz_offset_min);
    let next_month = next_month_start_minute(now_min, state.tz_offset_min);
    let lookback_from = (now_min - 3 * 1440).max(month_min);
    let fresh = fresh_from(today_start_minute(now_min, state.tz_offset_min), now_min, month_min);
    let read = async {
        let finished = state.days.totals(&state.db, &tenant, month_min, fresh).await?;
        // The rate starts partway through a day, so that one is read by the minute.
        let cut = finished.iter().map(|(d, _)| *d).find(|d| *d < lookback_from && lookback_from < d + DAY);
        let mut part = match cut {
            Some(d) => minute_rows(&state.db, &tenant, lookback_from, d + DAY - 1).await?,
            None => vec![],
        };
        part.retain(|row| cut.is_some_and(|d| (num(row, "minute") as i64) < d + DAY));
        anyhow::Ok((finished, part, minute_rows(&state.db, &tenant, fresh, now_min).await?))
    };
    let (finished, part, rows) = match read.await {
        Ok(r) => r,
        Err(e) => return unavailable("forecast", e),
    };
    let mut month: BTreeMap<String, u64> = BTreeMap::new();
    let mut recent: BTreeMap<String, u64> = BTreeMap::new();
    for (day, apps) in &finished {
        for (app, t) in apps.iter() {
            *month.entry(app.clone()).or_default() += t.cost_nusd;
            if *day >= lookback_from {
                *recent.entry(app.clone()).or_default() += t.cost_nusd;
            }
        }
    }
    for row in &part {
        *recent.entry(text(row, "app")).or_default() += num(row, "cost_nusd");
    }
    for row in &rows {
        let app = text(row, "app");
        let c = num(row, "cost_nusd");
        *month.entry(app.clone()).or_default() += c;
        if num(row, "minute") as i64 >= lookback_from {
            *recent.entry(app).or_default() += c;
        }
    }
    // Minutes of history behind the rate; +1 counts the current minute.
    let lookback_min = now_min - lookback_from + 1;
    let minutes_left = next_month - now_min - 1;
    let total = forecast_from(month.values().sum(), recent.values().sum(), lookback_min, minutes_left);
    let apps: BTreeMap<String, Forecast> = month
        .iter()
        .map(|(a, m)| (a.clone(), forecast_from(*m, recent.get(a).copied().unwrap_or(0), lookback_min, minutes_left)))
        .collect();
    Json(json!({"tenant": tenant, "total": total, "apps": apps})).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forecast_is_spent_plus_rate_times_days_left() {
        // $3 over the last 3 days = $1/day; 10 days left; $5 spent so far.
        let f = forecast_from(5_000_000_000, 3_000_000_000, 3 * 1440, 10 * 1440);
        assert!((f.daily_rate_usd - 1.0).abs() < 1e-9);
        assert!((f.month_end_usd - 15.0).abs() < 1e-9);
    }

    #[test]
    fn short_history_scales_up() {
        // $0.50 in the first 12 hours of a month = $1/day.
        let f = forecast_from(500_000_000, 500_000_000, 720, 29 * 1440 + 720);
        assert!((f.daily_rate_usd - 1.0).abs() < 1e-9);
        assert!((f.month_end_usd - 30.0).abs() < 1e-9);
    }

    #[test]
    fn switched_and_refused_calls_add_up() {
        let row = |k: &str, v: u64| HashMap::from([(k.to_string(), AttributeValue::N(v.to_string()))]);
        // Rows written before these counts existed have neither field.
        let c = add_counts(&[row("switched", 2), row("switched", 1), row("loop_cuts", 4), HashMap::new()]);
        assert_eq!(c, Counts { switched_calls: 3, loop_calls_refused: 4 });
    }

    #[test]
    fn next_month_wraps_the_year() {
        // 2026-12-17 21:30 UTC (18 Dec IST) -> 1 Jan 2027 00:00 IST = 2026-12-31 18:30 UTC.
        assert_eq!(next_month_start_minute(1_797_543_000 / 60, 330), 1_798_741_800 / 60);
    }
}
