//! The result of a cost test: each copied call next to the app's own call.

use std::collections::HashMap;

use aq_types::savings::Verdict;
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
pub(crate) const ENOUGH: usize = 10;

/// Repeatable random numbers: the same data always shows the same range.
pub(crate) struct Draws(u64);

impl Default for Draws {
    fn default() -> Self {
        Self(0x9E37_79B9_7F4A_7C15)
    }
}

impl Draws {
    pub(crate) fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }
}

/// The middle 95% of a figure worked out again on many redraws of the data.
pub(crate) fn range_of(mut redraw: impl FnMut() -> Option<f64>) -> (Option<f64>, Option<f64>) {
    let mut v: Vec<f64> = (0..RESAMPLES).filter_map(|_| redraw()).collect();
    v.sort_by(f64::total_cmp);
    let at = |q: f64| v.get((v.len().saturating_sub(1) as f64 * q) as usize).copied();
    (at(0.025), at(0.975))
}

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
    cached: f64,
    output: f64,
    ok: bool,
    /// We know what it cost. Without this a missing figure looks like $0.
    known: bool,
    cut_off: bool,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Side {
    pub calls: usize,
    pub failed: usize,
    /// Over the pairs compared. A copy that failed counts as its own cost plus
    /// the original call's: the app would still have needed an answer.
    pub avg_cost_usd: f64,
    /// Averages over calls that worked on both sides.
    pub avg_latency_ms: f64,
    pub avg_input_tokens: f64,
    pub avg_output_tokens: f64,
    pub cached_pct: f64,
    pub cut_off_pct: f64,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Outcome {
    /// Pairs compared: the app's own call worked, and we know what both cost.
    pub pairs: usize,
    /// Pairs left out because one side's cost is unknown.
    pub unknown: usize,
    pub verdict: Verdict,
    pub current: Side,
    pub candidate: Side,
    /// Percent cheaper (negative: dearer), and its likely (95%) range.
    pub saving_pct: Option<f64>,
    pub saving_low_pct: Option<f64>,
    pub saving_high_pct: Option<f64>,
}

fn side(all: &[Call], good: &[Call], avg_cost_usd: f64) -> Side {
    let sum = |f: fn(&Call) -> f64| good.iter().map(f).sum::<f64>();
    let avg = |f: fn(&Call) -> f64| if good.is_empty() { 0.0 } else { sum(f) / good.len() as f64 };
    Side {
        calls: all.len(),
        failed: all.iter().filter(|c| !c.ok).count(),
        avg_cost_usd,
        avg_latency_ms: avg(|c| c.latency_ms),
        avg_input_tokens: avg(|c| c.input),
        avg_output_tokens: avg(|c| c.output),
        cached_pct: sum(|c| c.cached) / sum(|c| c.input).max(1.0) * 100.0,
        cut_off_pct: avg(|c| if c.cut_off { 100.0 } else { 0.0 }),
    }
}

fn compare(pairs: &[(Call, Call)]) -> Outcome {
    let (cur, cand): (Vec<Call>, Vec<Call>) = pairs.iter().copied().unzip();
    let answered: Vec<&(Call, Call)> = pairs.iter().filter(|(a, _)| a.ok).collect();
    // What the app pays now, and what it would have paid with the change.
    let costs: Vec<(f64, f64)> = answered
        .iter()
        .filter(|(a, b)| a.known && b.known)
        .map(|(a, b)| (a.cost_usd, b.cost_usd + if b.ok { 0.0 } else { a.cost_usd }))
        .collect();
    let (good_cur, good_cand): (Vec<Call>, Vec<Call>) = answered.iter().filter(|(_, b)| b.ok).map(|p| **p).unzip();
    let total = |of: fn(&(f64, f64)) -> f64| costs.iter().map(of).sum::<f64>();
    let (now, then, n) = (total(|c| c.0), total(|c| c.1), costs.len().max(1) as f64);
    let saving = |a: f64, b: f64| (a > 0.0).then(|| (1.0 - b / a) * 100.0);
    let mut out = Outcome {
        pairs: costs.len(),
        unknown: answered.len() - costs.len(),
        current: side(&cur, &good_cur, now / n),
        candidate: side(&cand, &good_cand, then / n),
        saving_pct: saving(now, then),
        ..Default::default()
    };
    if costs.len() < ENOUGH || out.saving_pct.is_none() {
        return out;
    }
    // Bootstrap: redraw the pairs many times and see how much the saving moves.
    let mut draws = Draws::default();
    (out.saving_low_pct, out.saving_high_pct) = range_of(|| {
        let (a, b) = (0..costs.len()).map(|_| costs[draws.below(costs.len())]).fold((0.0, 0.0), |s, c| (s.0 + c.0, s.1 + c.1));
        saving(a, b)
    });
    out.verdict = match (out.saving_low_pct, out.saving_high_pct) {
        (Some(low), _) if low > 0.0 => Verdict::Cheaper,
        (_, Some(high)) if high < 0.0 => Verdict::Dearer,
        _ => Verdict::Unclear,
    };
    out
}

fn call(i: &HashMap<String, AttributeValue>) -> Call {
    Call {
        cost_usd: usd(num(i, "cost_nusd")),
        latency_ms: num(i, "latency_ms") as f64,
        input: num(i, "input_tokens") as f64,
        cached: num(i, "cached_tokens") as f64,
        output: num(i, "output_tokens") as f64,
        known: i.get("priced").and_then(|v| v.as_bool().ok()).copied().unwrap_or(false),
        ok: num(i, "status") < 400,
        cut_off: text(i, "finish_reason") == "length",
    }
}

/// GET /v1/test-result?tenant=..&test=..&from_ms=..&to_ms=..
pub async fn result(State(state): State<ApiState>, Query(q): Query<ResultQuery>) -> Response {
    match outcome(&state, &q.tenant, &q.test, q.from_ms, q.to_ms).await {
        Ok(o) => Json(o).into_response(),
        Err(e) => unavailable("test result", e),
    }
}

/// Compares a test's copies with the calls they were copied from.
pub(crate) async fn outcome(state: &ApiState, tenant: &str, test: &str, from_ms: u64, to_ms: u64) -> anyhow::Result<Outcome> {
    let mut calls: HashMap<String, Call> = HashMap::new();
    let mut copies: Vec<(String, Call)> = Vec::new();
    crate::savings::each_item(state, tenant, from_ms, to_ms, |i| {
        if !i.contains_key("costed") {
            return;
        }
        if text(i, "test_id") == test {
            copies.push((text(i, "copy_of"), call(i)));
        } else if !i.contains_key("test_id") {
            calls.insert(text(i, "event_id"), call(i));
        }
    })
    .await?;
    let pairs: Vec<(Call, Call)> = copies.iter().filter_map(|(of, copy)| Some((*calls.get(of)?, *copy))).collect();
    Ok(compare(&pairs))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(cost_usd: f64, ok: bool) -> Call {
        Call { cost_usd, latency_ms: 10.0, input: 1.0, cached: 0.0, output: 1.0, ok, known: true, cut_off: false }
    }

    #[test]
    fn a_failed_copy_saves_nothing() {
        // Ten calls at half the price, but two fail and have to be asked again.
        let mut pairs = vec![(c(2.0, true), c(1.0, true)); 8];
        pairs.extend([(c(2.0, true), c(0.0, false)); 2]);
        let o = compare(&pairs);
        assert_eq!((o.pairs, o.candidate.failed), (10, 2));
        assert!((o.saving_pct.unwrap() - 40.0).abs() < 1e-9, "40%, not 50%: {o:?}");
        // The app's own failed calls have no cost to compare with.
        assert_eq!(compare(&[(c(0.0, false), c(1.0, true))]).pairs, 0);
    }

    #[test]
    fn an_unknown_cost_is_not_a_saving() {
        let silent = Call { known: false, ..c(0.0, true) };
        let o = compare(&vec![(c(4.0, true), silent); 12]);
        assert_eq!((o.pairs, o.unknown, o.saving_pct, o.verdict), (0, 12, None, Verdict::Measuring));
    }

    #[test]
    fn a_model_against_itself_is_no_clear_difference() {
        let cost = |i: usize| 1.0 + (i * 7 % 10) as f64 * 0.1; // the same calls, answered a little differently
        let o = compare(&(0..30).map(|i| (c(cost(i), true), c(cost(i + 3), true))).collect::<Vec<_>>());
        assert!(o.saving_low_pct.unwrap() <= 0.0 && o.saving_high_pct.unwrap() >= 0.0, "{o:?}");
        assert_eq!(o.verdict, Verdict::Unclear);
        assert_eq!(compare(&vec![(c(1.0, true), c(1.0, true)); 12]).verdict, Verdict::Unclear);
        assert_eq!(compare(&vec![(c(1.0, true), c(1.2, true)); 12]).verdict, Verdict::Dearer);
        assert_eq!(compare(&vec![(c(1.0, true), c(0.8, true)); 12]).verdict, Verdict::Cheaper);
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
