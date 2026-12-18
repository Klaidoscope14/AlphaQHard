//! What an app's calls would cost on another model, and what a switch really
//! saved. The warning at 80% and the Optimise page both read this, so they
//! always name the same model and the same dollars.
//!
//! Every call is priced again on its own, with today's prices on both sides.

use std::collections::{BTreeMap, HashMap};

use aq_types::Usage;
use aq_types::savings::{Alternative, Group, Measured, Savings, Verdict};
use aws_sdk_dynamodb::types::AttributeValue;
use axum::Json;
use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::analytics::unavailable;
use crate::api::{ApiState, Params, minute_rows, now_ms, num, text, today_start_minute, usd};
use crate::pricing::Prices;
use crate::trials::{Draws, ENOUGH, Outcome, outcome, range_of};

const HOUR: u64 = 3_600_000;
const LOOKBACK: u64 = 7 * 24 * HOUR;
const HOURS_PER_MONTH: f64 = 730.0;
/// Less history than this says nothing about a month.
const MONTHLY_NEEDS_HOURS: f64 = 24.0;

/// One stored call, as far as money is concerned.
#[derive(Debug, Clone, Default)]
pub struct Call {
    ts_ms: u64,
    app: String,
    provider: String,
    model: String,
    switched_from: Option<String>,
    usage: Usage,
    usage_missing: bool,
    cut_off: bool,
    /// For a cost test's copy: the test, and the model it was tried against.
    test: Option<(String, Option<String>)>,
}

fn call(i: &HashMap<String, AttributeValue>) -> Call {
    Call {
        ts_ms: num(i, "ts_ms"),
        app: text(i, "app"),
        provider: text(i, "provider"),
        model: text(i, "model"),
        switched_from: Some(text(i, "switched_from")).filter(|m| !m.is_empty()),
        usage: Usage {
            input_tokens: num(i, "input_tokens"),
            output_tokens: num(i, "output_tokens"),
            reasoning_tokens: num(i, "reasoning_tokens"),
            cached_tokens: num(i, "cached_tokens"),
        },
        usage_missing: i.contains_key("usage_missing"),
        cut_off: text(i, "finish_reason") == "length",
        test: i.contains_key("test_id").then(|| (text(i, "test_id"), Some(text(i, "test_from")).filter(|m| !m.is_empty()))),
    }
}

/// Hands every call in the period to `each`, oldest first.
/// ponytail: reads raw events each time; keep hourly totals if a customer passes about a million calls a week.
async fn each_call(state: &ApiState, tenant: &str, from_ms: u64, to_ms: u64, mut each: impl FnMut(Call)) -> anyhow::Result<()> {
    each_item(state, tenant, from_ms, to_ms, |i| each(call(i))).await
}

pub(crate) async fn each_item(
    state: &ApiState,
    tenant: &str,
    from_ms: u64,
    to_ms: u64,
    mut each: impl FnMut(&HashMap<String, AttributeValue>),
) -> anyhow::Result<()> {
    let mut next = None;
    loop {
        let page = state
            .db
            .query()
            .table_name(aq_store::USAGE_EVENTS)
            .key_condition_expression("pk = :pk AND sk BETWEEN :a AND :b")
            .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
            .expression_attribute_values(":a", AttributeValue::S(format!("{from_ms:013}")))
            .expression_attribute_values(":b", AttributeValue::S(format!("{to_ms:013}~")))
            .set_exclusive_start_key(next)
            .send()
            .await?;
        page.items().iter().for_each(&mut each);
        next = page.last_evaluated_key().cloned();
        if next.is_none() {
            return Ok(());
        }
    }
}

// ---------- the same calls on another model ----------

#[derive(Debug, Default)]
struct Sums {
    /// Of the newest call.
    provider: String,
    calls: u64,
    unmeasured: u64,
    unpriced: u64,
    usage: Usage,
    cut_off: u64,
    first_ms: u64,
    last_ms: u64,
    now: u64,
    output: u64,
    reasoning: u64,
    cut_off_cost: u64,
    /// Model -> cost of these calls there: as they were, with nothing cached,
    /// and the output part alone (nano-dollars).
    on: BTreeMap<String, [u64; 3]>,
}

#[derive(Default)]
struct Groups {
    by: BTreeMap<(String, String), Sums>,
    /// When a switch last moved a call away from (app, model).
    switched_away: HashMap<(String, String), u64>,
    /// The newest cost test of (app, from, to).
    tests: HashMap<(String, String, String), Trial>,
}

/// A cost test and when its first and last copies were made.
#[derive(Debug, Clone, PartialEq)]
struct Trial {
    id: String,
    first_ms: u64,
    last_ms: u64,
}

impl Groups {
    fn add(&mut self, prices: &Prices, c: Call) {
        if let Some((id, from)) = c.test {
            // Copies are not the app's own calls, but they show what it would pay.
            if let Some(from) = from {
                let t = Trial { id, first_ms: c.ts_ms, last_ms: c.ts_ms };
                let newest = self.tests.entry((c.app, from, c.model)).or_insert_with(|| t.clone());
                if newest.id == t.id {
                    newest.last_ms = c.ts_ms;
                } else {
                    *newest = t;
                }
            }
            return;
        }
        if let Some(from) = c.switched_from {
            self.switched_away.insert((c.app.clone(), from), c.ts_ms);
        }
        let nothing_used = c.usage.input_tokens == 0 && c.usage.output_tokens == 0;
        if nothing_used && !c.usage_missing {
            return; // refused calls cost nothing anywhere
        }
        let s = self.by.entry((c.app, c.model.clone())).or_default();
        if s.first_ms == 0 {
            s.first_ms = c.ts_ms;
        }
        s.last_ms = c.ts_ms;
        s.provider.clone_from(&c.provider);
        if c.usage_missing {
            s.unmeasured += 1;
            return;
        }
        let price = |model: &str, u: &Usage| prices.cost_nusd(&c.provider, model, u).unwrap_or(0);
        let Some(now) = prices.cost_nusd(&c.provider, &c.model, &c.usage) else {
            s.unpriced += 1;
            return;
        };
        let only_output = Usage { output_tokens: c.usage.output_tokens, ..Default::default() };
        let only_reasoning = Usage { output_tokens: c.usage.reasoning_tokens, ..Default::default() };
        let uncached = Usage { cached_tokens: 0, ..c.usage };
        s.calls += 1;
        s.now += now;
        s.output += price(&c.model, &only_output);
        s.reasoning += price(&c.model, &only_reasoning);
        s.usage.input_tokens += c.usage.input_tokens;
        s.usage.output_tokens += c.usage.output_tokens;
        s.usage.cached_tokens += c.usage.cached_tokens;
        if c.cut_off {
            s.cut_off += 1;
            s.cut_off_cost += now;
        }
        for other in prices.others(&c.provider, &c.model) {
            let on = s.on.entry(other.into()).or_default();
            for (sum, u) in on.iter_mut().zip([&c.usage, &uncached, &only_output]) {
                *sum += price(other, u);
            }
        }
    }

    fn finish(self, now_ms: u64, results: &HashMap<(String, String, String), Outcome>) -> Vec<Group> {
        let gone = self.switched_away;
        self.by
            .into_iter()
            // After a switch, calls on the old model are history, not something to save on.
            .filter(|(k, s)| gone.get(k).is_none_or(|at| s.last_ms > *at))
            .map(|((app, model), s)| {
                let hours = now_ms.saturating_sub(s.first_ms) as f64 / HOUR as f64;
                let monthly = |usd: f64| (hours >= MONTHLY_NEEDS_HOURS).then(|| usd * HOURS_PER_MONTH / hours);
                let now = usd(s.now);
                let this = model.clone();
                let mut alternatives: Vec<Alternative> = s
                    .on
                    .into_iter()
                    .map(|(model, sums)| {
                        let [same, uncached, output] = sums.map(usd);
                        let tried = results.get(&(app.clone(), this.clone(), model.clone()));
                        Alternative {
                            model,
                            same_length_usd: same,
                            breaks_even_at_length: (output > 0.0).then(|| (now - uncached + output) / output).filter(|x| *x > 1.0),
                            measured: tried.and_then(|o| measured(o, now, &monthly)),
                        }
                    })
                    .collect();
                alternatives.sort_by(|a, b| a.same_length_usd.total_cmp(&b.same_length_usd));
                Group {
                    app,
                    model,
                    provider: s.provider,
                    calls: s.calls,
                    unmeasured: s.unmeasured,
                    unpriced: s.unpriced,
                    hours,
                    cost_usd: now,
                    monthly_cost_usd: monthly(now),
                    input_tokens: s.usage.input_tokens,
                    cached_tokens: s.usage.cached_tokens,
                    output_tokens: s.usage.output_tokens,
                    output_usd: usd(s.output),
                    reasoning_usd: usd(s.reasoning),
                    cut_off: s.cut_off,
                    cut_off_usd: usd(s.cut_off_cost),
                    best: best(&alternatives).cloned(),
                    alternatives,
                }
            })
            .collect()
    }
}

fn measured(o: &Outcome, cost: f64, monthly: &impl Fn(f64) -> Option<f64>) -> Option<Measured> {
    let saving_pct = o.saving_pct?;
    let saving_usd = cost * saving_pct / 100.0;
    Some(Measured {
        verdict: o.verdict,
        calls: o.pairs,
        saving_pct,
        low_pct: o.saving_low_pct?,
        high_pct: o.saving_high_pct?,
        saving_usd,
        monthly_saving_usd: monthly(saving_usd),
    })
}

/// The biggest measured saving. If there is none, the untested model with the
/// lowest prices for these calls, if it could save money with nothing cached.
fn best(all: &[Alternative]) -> Option<&Alternative> {
    let saves = |a: &Alternative| a.cheaper().map(|m| m.saving_pct);
    all.iter()
        .filter(|a| saves(a).is_some())
        .max_by(|a, b| saves(a).unwrap_or(0.0).total_cmp(&saves(b).unwrap_or(0.0)))
        .or_else(|| all.iter().find(|a| a.measured.is_none() && a.breaks_even_at_length.is_some()))
}

/// GET /v1/savings?tenant=dev — every app and model used in the last 7 days.
pub async fn savings(State(state): State<ApiState>, Query(p): Query<Params>) -> Response {
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    let now = now_ms();
    let prices = state.prices.of(&tenant).await;
    let mut groups = Groups::default();
    if let Err(e) = each_call(&state, &tenant, now - LOOKBACK, now, |c| groups.add(&prices, c)).await {
        return unavailable("savings", e);
    }
    let mut results = HashMap::new();
    for (key, t) in &groups.tests {
        // The copied calls began before their copies.
        match outcome(&state, &tenant, &t.id, t.first_ms.saturating_sub(HOUR / 4), t.last_ms).await {
            Ok(o) if o.verdict != Verdict::Measuring => _ = results.insert(key.clone(), o),
            Ok(_) => {}
            Err(e) => return unavailable("savings", e),
        }
    }
    Json(Savings { days: LOOKBACK / (24 * HOUR), groups: groups.finish(now, &results) }).into_response()
}

// ---------- what a switch really saved ----------

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct SwitchResult {
    pub calls_before: usize,
    pub calls_after: usize,
    pub unmeasured: usize,
    pub avg_before_usd: f64,
    pub avg_after_usd: f64,
    /// Cost since the switch, and what as many calls cost before it.
    pub spent_usd: f64,
    pub would_have_cost_usd: f64,
    pub saved_usd: f64,
    /// Percent cheaper per call (negative: dearer), with its likely (95%) range.
    pub saving_pct: Option<f64>,
    pub saving_low_pct: Option<f64>,
    pub saving_high_pct: Option<f64>,
}

fn before_and_after(before: &[f64], after: &[f64]) -> SwitchResult {
    let avg = |v: &[f64]| if v.is_empty() { 0.0 } else { v.iter().sum::<f64>() / v.len() as f64 };
    let (a, b) = (avg(before), avg(after));
    let mut r = SwitchResult {
        calls_before: before.len(),
        calls_after: after.len(),
        avg_before_usd: a,
        avg_after_usd: b,
        spent_usd: after.iter().sum(),
        ..Default::default()
    };
    if a <= 0.0 || after.is_empty() {
        return r;
    }
    r.would_have_cost_usd = a * after.len() as f64;
    r.saved_usd = r.would_have_cost_usd - r.spent_usd;
    r.saving_pct = Some((1.0 - b / a) * 100.0);
    if before.len() >= ENOUGH && after.len() >= ENOUGH {
        let mut draws = Draws::default();
        let mut redraw = |v: &[f64]| (0..v.len()).map(|_| v[draws.below(v.len())]).sum::<f64>() / v.len() as f64;
        (r.saving_low_pct, r.saving_high_pct) = range_of(|| {
            let (x, y) = (redraw(before), redraw(after));
            (x > 0.0).then(|| (1.0 - y / x) * 100.0)
        });
    }
    r
}

#[derive(Deserialize)]
pub struct SwitchQuery {
    tenant: String,
    app: String,
    from: String,
    to: String,
    /// When the switch was applied, and when it ended (0: still on).
    at_ms: u64,
    until_ms: u64,
}

/// GET /v1/switch-result — cost per call in the week before a switch and since.
pub async fn switch_result(State(state): State<ApiState>, Query(q): Query<SwitchQuery>) -> Response {
    let until = if q.until_ms == 0 { now_ms() } else { q.until_ms };
    let prices = state.prices.of(&q.tenant).await;
    let (mut before, mut after, mut unmeasured) = (Vec::new(), Vec::new(), 0);
    let read = each_call(&state, &q.tenant, q.at_ms.saturating_sub(LOOKBACK), until, |c| {
        if c.test.is_some() || c.app != q.app {
            return;
        }
        let moved = c.model == q.to && c.switched_from.as_deref() == Some(q.from.as_str()) && c.ts_ms >= q.at_ms;
        // Calls that still reached the old model after `at_ms` beat the new rule to the proxy.
        let old = c.model == q.from && c.ts_ms < q.at_ms;
        if !moved && !old {
            return;
        }
        match prices.cost_nusd(&c.provider, &c.model, &c.usage).filter(|_| !c.usage_missing) {
            Some(0) => {} // refused: not an answered call on either side
            Some(cost) => if moved { after.push(usd(cost)) } else { before.push(usd(cost)) },
            None => unmeasured += 1,
        }
    });
    if let Err(e) = read.await {
        return unavailable("switch result", e);
    }
    Json(SwitchResult { unmeasured, ..before_and_after(&before, &after) }).into_response()
}

// ---------- a budget from real spend ----------

const DAYS_NEEDED: usize = 3;
const HEADROOM: f64 = 1.5;

#[derive(Debug, PartialEq, Serialize)]
pub struct SuggestedBudget {
    pub app: String,
    pub full_days: usize,
    pub days_needed: usize,
    pub busiest_day_usd: f64,
    /// A daily limit, once there are enough full days.
    pub daily_usd: Option<f64>,
}

/// `days`: spend (nano-dollars) on each full day, oldest first. The day an app
/// first appears is only part of a day, so it does not count.
fn suggest_budget(app: &str, days: &[u64], first_day_is_full: bool) -> SuggestedBudget {
    let started = days.iter().position(|d| *d > 0).map(|i| if i == 0 && first_day_is_full { 0 } else { i + 1 });
    let full = started.map_or(&[][..], |i| &days[i..]);
    let busiest = usd(full.iter().copied().max().unwrap_or(0));
    let daily_usd = (full.len() >= DAYS_NEEDED && busiest > 0.0).then(|| {
        // Two digits are enough for a limit; round up.
        let unit = 10f64.powf((busiest * HEADROOM).log10().floor() - 1.0);
        let rounded = (busiest * HEADROOM / unit - 1e-9).ceil() * unit;
        (rounded * 1e9).round() / 1e9
    });
    SuggestedBudget { app: app.into(), full_days: full.len(), days_needed: DAYS_NEEDED, busiest_day_usd: busiest, daily_usd }
}

/// GET /v1/suggested-budgets?tenant=dev — from the last 7 full days.
pub async fn suggested_budgets(State(state): State<ApiState>, Query(p): Query<Params>) -> Response {
    const DAYS: i64 = 8; // one more than we use, to see whether the first was a full day
    let tenant = p.tenant.unwrap_or_else(|| "dev".into());
    let today = today_start_minute((now_ms() / 60_000) as i64, state.tz_offset_min);
    let first = today - DAYS * 1440;
    let rows = match minute_rows(&state.db, &tenant, first, today - 1).await {
        Ok(r) => r,
        Err(e) => return unavailable("suggested budgets", e),
    };
    let mut apps: BTreeMap<String, Vec<u64>> = BTreeMap::new();
    for row in &rows {
        let day = (num(row, "minute") as i64 - first).div_euclid(1440);
        if (0..DAYS).contains(&day) {
            apps.entry(text(row, "app")).or_insert_with(|| vec![0; DAYS as usize])[day as usize] += num(row, "cost_nusd");
        }
    }
    let budgets: Vec<_> = apps.iter().map(|(app, d)| suggest_budget(app, &d[1..], d[0] > 0)).collect();
    Json(json!({"tenant": tenant, "budgets": budgets})).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DS: &str = "deepseek-ai/deepseek-v4.1-flash-1017";
    const GLM: &str = "zai-org/glm-5.3-flash";
    const NOW: u64 = 1_797_600_000_000;

    fn prices() -> Prices {
        Prices::from_json(include_str!("../../../../config/prices.json")).unwrap()
    }

    fn one(model: &str, input: u64, cached: u64, output: u64) -> Call {
        let usage = Usage { input_tokens: input, cached_tokens: cached, output_tokens: output, reasoning_tokens: 0 };
        Call { ts_ms: NOW - 24 * HOUR, app: "bot".into(), provider: "hive".into(), model: model.into(), usage, ..Default::default() }
    }

    fn groups(calls: impl IntoIterator<Item = Call>) -> Vec<Group> {
        let (p, mut g) = (prices(), Groups::default());
        calls.into_iter().for_each(|c| g.add(&p, c));
        g.finish(NOW, &HashMap::new())
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn a_switch_that_raises_the_bill_is_never_suggested() {
        // 95% cached: DeepSeek $0.0001135 a call, GLM $0.000137.
        let g = &groups(vec![one(DS, 10_000, 9_500, 100); 1000])[0];
        assert!(near(g.cost_usd, 0.1135), "{g:?}");
        let glm = g.alternatives.iter().find(|a| a.model == GLM).unwrap();
        assert!(near(glm.same_length_usd, 0.137) && glm.breaks_even_at_length.is_none());
        assert_eq!(g.best, None);
    }

    #[test]
    fn an_untested_model_is_only_worth_testing() {
        // 1,000 in, 300 out, a thousand times: $0.205, or $0.101 if GLM used the same tokens.
        let g = &groups(vec![one(DS, 1000, 0, 300); 1000])[0];
        let best = g.best.clone().unwrap();
        assert!(near(g.cost_usd, 0.205) && near(best.same_length_usd, 0.101), "{best:?}");
        assert_eq!((best.model.as_str(), best.measured), (GLM, None));
        // $0.155 left for output after GLM's input; its output costs $0.051.
        assert!(near(best.breaks_even_at_length.unwrap(), 0.155 / 0.051));
    }

    #[test]
    fn dollars_come_from_the_cost_test() {
        let after = |saving: f64, low: f64, high: f64, verdict: Verdict| {
            let copy = |id: &str, after_ms: u64| Call { ts_ms: NOW - HOUR + after_ms, test: Some((id.into(), Some(DS.into()))), ..one(GLM, 1000, 0, 900) };
            let (p, mut g) = (prices(), Groups::default());
            vec![one(DS, 1000, 0, 300); 1000].into_iter().chain([copy("old", 0), copy("new", 1), copy("new", 9)]).for_each(|c| g.add(&p, c));
            let key = ("bot".to_string(), DS.to_string(), GLM.to_string());
            assert_eq!(g.tests[&key], Trial { id: "new".into(), first_ms: NOW - HOUR + 1, last_ms: NOW - HOUR + 9 });
            let o = Outcome { pairs: 30, saving_pct: Some(saving), saving_low_pct: Some(low), saving_high_pct: Some(high), verdict, ..Default::default() };
            g.finish(NOW, &HashMap::from([(key, o)])).remove(0)
        };
        let m = after(20.0, 10.0, 30.0, Verdict::Cheaper).best.unwrap().measured.unwrap();
        assert!(near(m.saving_usd, 0.041) && near(m.monthly_saving_usd.unwrap(), 0.041 * 730.0 / 24.0), "{m:?}");
        // What really happened on Hive: longer answers made GLM dearer.
        let g = after(-87.0, -122.0, -56.0, Verdict::Dearer);
        assert!(g.best.as_ref().is_none_or(|b| b.model != GLM), "{:?}", g.best);
    }

    #[test]
    fn a_saving_that_needs_caching_is_not_suggested() {
        // GLM wins by a little only if it also caches the prompts.
        let g = &groups(vec![one(DS, 10_000, 9_000, 400)])[0];
        let glm = g.alternatives.iter().find(|a| a.model == GLM).unwrap();
        assert!(glm.same_length_usd < g.cost_usd && glm.breaks_even_at_length.is_none(), "{glm:?}");
        assert_eq!(g.best, None);
    }

    #[test]
    fn every_call_counts_and_the_rest_is_reported() {
        let mut calls = vec![one(DS, 1000, 0, 300); 12_000];
        calls.push(Call { usage_missing: true, usage: Usage::default(), ..one(DS, 0, 0, 0) });
        calls.push(Call { test: Some(("t".into(), None)), ..one(DS, 1000, 0, 300) });
        calls.push(one(DS, 0, 0, 0)); // refused
        calls.push(one("new/model", 10, 0, 10));
        let g = groups(calls);
        assert_eq!((g[0].calls, g[0].unmeasured), (12_000, 1));
        assert_eq!((g[1].model.as_str(), g[1].calls, g[1].unpriced), ("new/model", 0, 1));
    }

    #[test]
    fn no_monthly_figure_from_a_few_hours() {
        let c = Call { ts_ms: NOW - 3 * HOUR, ..one(DS, 1000, 0, 300) };
        let g = &groups([c])[0];
        assert_eq!(g.monthly_cost_usd, None);
    }

    #[test]
    fn nothing_is_suggested_for_a_model_the_owner_switched_away_from() {
        let old = one(DS, 1000, 0, 300);
        let moved = Call { ts_ms: old.ts_ms + 1, switched_from: Some(DS.into()), ..one(GLM, 1000, 0, 300) };
        let models = |g: Vec<Group>| g.into_iter().map(|g| g.model).collect::<Vec<_>>();
        assert_eq!(models(groups([old.clone(), moved.clone()])), [GLM]);
        // Switched back: it is in use again.
        assert_eq!(models(groups([old.clone(), moved, Call { ts_ms: old.ts_ms + 2, ..old }])), [DS, GLM]);
    }

    #[test]
    fn a_switch_that_cost_more_shows_as_a_loss() {
        let r = before_and_after(&[1.0; 20], &[1.5; 10]);
        assert!(near(r.saved_usd, -5.0) && near(r.saving_pct.unwrap(), -50.0));
        assert!(r.saving_high_pct.unwrap() < 0.0);
        let r = before_and_after(&[2.0; 20], &[1.0; 4]);
        assert!(near(r.saved_usd, 4.0) && r.saving_low_pct.is_none(), "too few calls for a range");
        assert_eq!(before_and_after(&[], &[1.0]).saving_pct, None);
    }

    #[test]
    fn a_budget_needs_three_full_days() {
        let d = |v: &[f64]| v.iter().map(|x| (x * 1e9) as u64).collect::<Vec<_>>();
        // The first day is partial, then $2.10, $2.40 and $3.00.
        let b = suggest_budget("bot", &d(&[0.0, 0.0, 0.0, 9.0, 2.1, 2.4, 3.0]), false);
        assert_eq!((b.full_days, b.daily_usd), (3, Some(4.5)));
        assert_eq!(suggest_budget("bot", &d(&[0.0, 0.0, 0.0, 0.0, 9.0, 2.4, 3.0]), false).daily_usd, None);
        // In use since before the period: every day is a full one.
        assert_eq!(suggest_budget("bot", &d(&[0.0123, 0.0, 0.0]), true).daily_usd, Some(0.019));
        assert_eq!(suggest_budget("bot", &[], false).daily_usd, None);
    }
}
