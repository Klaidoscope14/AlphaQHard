//! The result of a cost test: each copied call next to the app's own call.

use std::collections::HashMap;

use aws_sdk_dynamodb::types::AttributeValue;
use axum::Json;
use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};

use crate::analytics::unavailable;
use crate::api::{ApiState, num, text, usd};

/// Resamples for the likely range of the saving.
const RESAMPLES: usize = 2000;
/// Below this many pairs a range would look surer than it is.
const ENOUGH: usize = 10;

#[derive(Deserialize)]
pub struct ResultQuery {
    tenant: String,
    test: String,
    from_ms: u64,
    to_ms: u64,
}

#[derive(Debug, Clone, Copy)]
struct Call {
    cost_usd: f64,
    latency_ms: f64,
    input: f64,
    output: f64,
    ok: bool,
    cut_off: bool,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Side {
    pub calls: usize,
    pub failed: usize,
    /// Averages over calls that worked on both sides.
    pub avg_cost_usd: f64,
    pub avg_latency_ms: f64,
    pub avg_input_tokens: f64,
    pub avg_output_tokens: f64,
    pub cut_off_pct: f64,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Outcome {
    /// Pairs where both calls worked; everything is compared on these.
    pub pairs: usize,
    pub current: Side,
    pub candidate: Side,
    /// Percent cheaper (negative: dearer), and its likely (95%) range.
    pub saving_pct: Option<f64>,
    pub saving_low_pct: Option<f64>,
    pub saving_high_pct: Option<f64>,
}

fn side(all: &[Call], good: &[Call]) -> Side {
    let avg = |f: fn(&Call) -> f64| if good.is_empty() { 0.0 } else { good.iter().map(f).sum::<f64>() / good.len() as f64 };
    Side {
        calls: all.len(),
        failed: all.iter().filter(|c| !c.ok).count(),
        avg_cost_usd: avg(|c| c.cost_usd),
        avg_latency_ms: avg(|c| c.latency_ms),
        avg_input_tokens: avg(|c| c.input),
        avg_output_tokens: avg(|c| c.output),
        cut_off_pct: avg(|c| if c.cut_off { 100.0 } else { 0.0 }),
    }
}

fn compare(pairs: &[(Call, Call)]) -> Outcome {
    let (cur, cand): (Vec<Call>, Vec<Call>) = pairs.iter().copied().unzip();
    let good: Vec<(Call, Call)> = pairs.iter().copied().filter(|(a, b)| a.ok && b.ok).collect();
    let (good_cur, good_cand): (Vec<Call>, Vec<Call>) = good.iter().copied().unzip();
    let mut out =
        Outcome { pairs: good.len(), current: side(&cur, &good_cur), candidate: side(&cand, &good_cand), ..Default::default() };
    let saving = |a: f64, b: f64| (a > 0.0).then(|| (1.0 - b / a) * 100.0);
    out.saving_pct = saving(out.current.avg_cost_usd, out.candidate.avg_cost_usd);
    if good.len() < ENOUGH || out.saving_pct.is_none() {
        return out;
    }
    // Bootstrap: redraw the pairs many times and see how much the saving moves.
    // A fixed seed, so the same data always shows the same range.
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut pick = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % good.len() as u64) as usize
    };
    let mut savings: Vec<f64> = (0..RESAMPLES)
        .filter_map(|_| {
            let (a, b) = (0..good.len()).fold((0.0, 0.0), |(a, b), _| {
                let (x, y) = &good[pick()];
                (a + x.cost_usd, b + y.cost_usd)
            });
            saving(a, b)
        })
        .collect();
    savings.sort_by(f64::total_cmp);
    let at = |q: f64| savings.get(((savings.len() - 1) as f64 * q) as usize).copied();
    (out.saving_low_pct, out.saving_high_pct) = (at(0.025), at(0.975));
    out
}

fn call(i: &HashMap<String, AttributeValue>) -> Call {
    Call {
        cost_usd: usd(num(i, "cost_nusd")),
        latency_ms: num(i, "latency_ms") as f64,
        input: num(i, "input_tokens") as f64,
        output: num(i, "output_tokens") as f64,
        ok: num(i, "status") < 400,
        cut_off: text(i, "finish_reason") == "length",
    }
}

/// GET /v1/test-result?tenant=..&test=..&from_ms=..&to_ms=..
pub async fn result(State(state): State<ApiState>, Query(q): Query<ResultQuery>) -> Response {
    let mut calls: HashMap<String, Call> = HashMap::new();
    let mut copies: Vec<(String, Call)> = Vec::new();
    let mut next = None;
    loop {
        let page = state
            .db
            .query()
            .table_name(aq_store::USAGE_EVENTS)
            .key_condition_expression("pk = :pk AND sk BETWEEN :a AND :b")
            .expression_attribute_values(":pk", AttributeValue::S(q.tenant.clone()))
            .expression_attribute_values(":a", AttributeValue::S(format!("{:013}", q.from_ms)))
            .expression_attribute_values(":b", AttributeValue::S(format!("{:013}~", q.to_ms)))
            .set_exclusive_start_key(next)
            .send()
            .await;
        let page = match page {
            Ok(p) => p,
            Err(e) => return unavailable("test result", aws_sdk_dynamodb::error::DisplayErrorContext(e)),
        };
        for i in page.items().iter().filter(|i| i.contains_key("costed")) {
            if text(i, "test_id") == q.test {
                copies.push((text(i, "copy_of"), call(i)));
            } else if !i.contains_key("test_id") {
                calls.insert(text(i, "event_id"), call(i));
            }
        }
        next = page.last_evaluated_key().cloned();
        if next.is_none() {
            break;
        }
    }
    let pairs: Vec<(Call, Call)> = copies.iter().filter_map(|(of, copy)| Some((*calls.get(of)?, *copy))).collect();
    Json(compare(&pairs)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(cost_usd: f64, ok: bool) -> Call {
        Call { cost_usd, latency_ms: 10.0, input: 1.0, output: 1.0, ok, cut_off: false }
    }

    #[test]
    fn compares_only_pairs_where_both_worked() {
        // The copy that failed cost nothing; it must not look like a saving.
        let o = compare(&[(c(4.0, true), c(1.0, true)), (c(4.0, true), c(0.0, false))]);
        assert_eq!((o.pairs, o.saving_pct, o.candidate.failed), (1, Some(75.0), 1));
        assert_eq!(o.saving_low_pct, None, "too few pairs for a range");
    }

    #[test]
    fn the_range_surrounds_the_saving() {
        let pairs: Vec<_> = (0..30).map(|i| (c(2.0 + (i % 5) as f64, true), c(1.0 + (i % 7) as f64 * 0.1, true))).collect();
        let o = compare(&pairs);
        let (lo, mid, hi) = (o.saving_low_pct.unwrap(), o.saving_pct.unwrap(), o.saving_high_pct.unwrap());
        assert!(lo < mid && mid < hi && hi - lo < 30.0, "{lo} {mid} {hi}");
        assert_eq!(compare(&pairs), o, "same data, same answer");
    }

    #[test]
    fn nothing_measured_yet() {
        assert_eq!(compare(&[]), Outcome::default());
    }
}
