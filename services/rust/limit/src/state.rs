//! Budgets, per-app state, and the rule that moves an app between
//! normal → warning → holding/stopped. Pure logic: no I/O, easy to test.

use std::collections::BTreeMap;

use aq_types::AppMode;
use serde::{Deserialize, Serialize};

use crate::policy::CallDecision;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Period {
    Day,
    Month,
}

/// What happens when an app reaches 100% of its budget.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AtLimit {
    /// Hold new calls and ask the owner to continue or stop.
    Hold,
    /// Refuse new calls straight away.
    Stop,
}

/// What happens if the owner does not answer before the hold ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnTimeout {
    Stop,
    Continue,
}

/// A spending limit. `app = "*"` is the default for every app without its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Budget {
    pub app: String,
    pub period: Period,
    /// Limit in nano-dollars (1e-9 USD).
    pub limit_nusd: u64,
    /// Warning level, percent of the limit (e.g. 80).
    pub warn_pct: u8,
    pub at_limit: AtLimit,
    /// How long calls are held while waiting for the owner.
    pub hold_timeout_s: u64,
    pub on_timeout: OnTimeout,
    /// Model to suggest at the warning; if unset, the cheapest known
    /// model from the same provider is suggested.
    #[serde(default)]
    pub suggest_model: Option<String>,
}

/// An app's current standing. Saved by the limit service.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppState {
    pub app: String,
    pub mode: AppMode,
    pub spend_nusd: u64,
    pub limit_nusd: u64,
    /// Spend as basis points of the limit (10000 = 100%).
    pub spend_bp: u64,
    /// Start of the budget period this state is for.
    pub period_start_ms: u64,
    /// When the current mode began.
    pub since_ms: u64,
    pub hold_until_ms: Option<u64>,
    /// Decision the owner is asked to make while holding.
    pub decision_id: Option<String>,
    /// Whether the control service has accepted that decision.
    pub decision_registered: bool,
    pub stopped_by_owner: bool,
    /// Period for which the warning was already sent (once per period).
    pub warned_for_period: Option<u64>,
    /// Day for which the owner was told about calls without a price (once a day).
    pub unpriced_day: Option<u64>,
    /// Owner-approved model replacements: requested -> used.
    pub model_switch: BTreeMap<String, String>,
    /// Cedar policies behind the current decision.
    pub reasons: Vec<String>,
}

/// Things that happened during a step, for alerts and decisions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    Warned,
    Held { decision_id: String, hold_until_ms: u64 },
    StoppedAtLimit,
    Released,
    /// Calls on models without a price, which the budget cannot see.
    Unpriced { calls: u64, models: Vec<String> },
}

/// Spend in basis points of the limit. A zero limit counts as fully used.
pub fn basis_points(spend_nusd: u64, limit_nusd: u64) -> u64 {
    if limit_nusd == 0 {
        return 10_000;
    }
    ((spend_nusd as u128 * 10_000) / limit_nusd as u128).min(u64::MAX as u128) as u64
}

/// An app without a budget: nothing to measure, but the owner's Stop still counts.
pub fn step_without_budget(prev: &AppState, now_ms: u64, may_call: impl FnOnce(u64, bool) -> CallDecision) -> AppState {
    let decision = may_call(0, prev.stopped_by_owner);
    let mode = if decision.allowed { AppMode::Normal } else { AppMode::Stopped };
    AppState {
        mode,
        reasons: decision.reasons,
        since_ms: if mode == prev.mode { prev.since_ms } else { now_ms },
        spend_bp: 0,
        period_start_ms: 0,
        hold_until_ms: None,
        decision_id: None,
        ..prev.clone()
    }
}

/// Works out an app's new state. `may_call` asks the Cedar policies
/// (spend in basis points, stopped by owner) -> decision.
pub fn step(
    prev: &AppState,
    budget: &Budget,
    spend_nusd: u64,
    period_start_ms: u64,
    now_ms: u64,
    new_decision_id: impl FnOnce() -> String,
    may_call: impl FnOnce(u64, bool) -> CallDecision,
) -> (AppState, Vec<Change>) {
    let mut s = prev.clone();
    let mut changes = Vec::new();

    // A new day or month starts afresh (the owner's model switches stay).
    if s.period_start_ms != period_start_ms {
        // A Stop ends with the budget period it was made in. A new or edited
        // budget (0: there was none) is not a new period.
        if s.period_start_ms != 0 && s.since_ms < period_start_ms {
            s.stopped_by_owner = false;
        }
        s.period_start_ms = period_start_ms;
        s.warned_for_period = None;
    }
    s.spend_nusd = spend_nusd;
    s.limit_nusd = budget.limit_nusd;
    s.spend_bp = basis_points(spend_nusd, budget.limit_nusd);

    let decision = may_call(s.spend_bp, s.stopped_by_owner);
    s.reasons = decision.reasons;
    let mode = if !decision.allowed {
        if s.stopped_by_owner || budget.at_limit == AtLimit::Stop { AppMode::Stopped } else { AppMode::Holding }
    } else if s.spend_bp >= u64::from(budget.warn_pct) * 100 {
        AppMode::Warning
    } else {
        AppMode::Normal
    };

    if mode == AppMode::Holding && prev.mode != AppMode::Holding {
        let id = new_decision_id();
        let until = now_ms + budget.hold_timeout_s * 1000;
        s.decision_id = Some(id.clone());
        s.decision_registered = false;
        s.hold_until_ms = Some(until);
        changes.push(Change::Held { decision_id: id, hold_until_ms: until });
    }
    if prev.mode == AppMode::Holding && mode != AppMode::Holding {
        s.decision_id = None;
        s.decision_registered = false;
        s.hold_until_ms = None;
        // Only "released" if calls really flow again (not when the hold ends in a stop).
        if mode != AppMode::Stopped {
            changes.push(Change::Released);
        }
    }
    if mode == AppMode::Stopped && prev.mode != AppMode::Stopped && !s.stopped_by_owner {
        changes.push(Change::StoppedAtLimit);
    }
    if mode == AppMode::Warning && s.warned_for_period != Some(period_start_ms) {
        s.warned_for_period = Some(period_start_ms);
        changes.push(Change::Warned);
    }
    if mode != prev.mode {
        s.since_ms = now_ms;
    }
    s.mode = mode;
    (s, changes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const USD: u64 = 1_000_000_000;

    fn budget(at_limit: AtLimit) -> Budget {
        Budget {
            app: "bot".into(),
            period: Period::Day,
            limit_nusd: USD,
            warn_pct: 80,
            at_limit,
            hold_timeout_s: 120,
            on_timeout: OnTimeout::Stop,
            suggest_model: None,
        }
    }

    /// Same rule as the Cedar policies, for testing the state logic alone.
    fn cedar_like(bp: u64, stopped: bool) -> CallDecision {
        let allowed = bp < 10_000 && !stopped;
        CallDecision { allowed, reasons: vec![if allowed { "allow-calls" } else { "budget-reached" }.into()] }
    }

    fn run(prev: &AppState, b: &Budget, spend: u64, now: u64) -> (AppState, Vec<Change>) {
        step(prev, b, spend, 0, now, || "d1".into(), cedar_like)
    }

    #[test]
    fn normal_then_warning_once_per_period() {
        let b = budget(AtLimit::Hold);
        let (s, c) = run(&AppState::default(), &b, USD / 2, 1);
        assert_eq!((s.mode, c.len()), (AppMode::Normal, 0));
        let (s, c) = run(&s, &b, USD * 85 / 100, 2);
        assert_eq!((s.mode, c), (AppMode::Warning, vec![Change::Warned]));
        let (s, c) = run(&s, &b, USD * 90 / 100, 3);
        assert_eq!((s.mode, c.len()), (AppMode::Warning, 0), "warn only once");
    }

    #[test]
    fn at_limit_holds_with_a_decision_and_deadline() {
        let b = budget(AtLimit::Hold);
        let (s, c) = run(&AppState::default(), &b, USD, 1_000);
        assert_eq!(s.mode, AppMode::Holding);
        assert_eq!(c, vec![Change::Held { decision_id: "d1".into(), hold_until_ms: 121_000 }]);
        assert_eq!(s.reasons, vec!["budget-reached"]);
        // Still over the limit: stays holding, no second decision.
        let (s2, c2) = step(&s, &b, USD * 2, 0, 2_000, || panic!("no new decision"), cedar_like);
        assert_eq!((s2.mode, c2.len(), s2.hold_until_ms), (AppMode::Holding, 0, Some(121_000)));
    }

    #[test]
    fn raising_the_limit_releases_the_hold() {
        let mut b = budget(AtLimit::Hold);
        let (s, _) = run(&AppState::default(), &b, USD, 1);
        b.limit_nusd = 2 * USD; // owner chose Continue and added $1
        let (s, c) = run(&s, &b, USD, 2);
        assert_eq!(s.mode, AppMode::Normal);
        assert_eq!(c, vec![Change::Released]);
        assert!(s.decision_id.is_none() && s.hold_until_ms.is_none());
    }

    #[test]
    fn hold_ending_in_stop_is_not_a_release() {
        let b = budget(AtLimit::Hold);
        let (s, _) = run(&AppState::default(), &b, USD, 1);
        let s = AppState { stopped_by_owner: true, ..s }; // owner (or the timeout) chose Stop
        let (s, c) = run(&s, &b, USD, 2);
        assert_eq!(s.mode, AppMode::Stopped);
        assert!(c.is_empty(), "no Released and no StoppedAtLimit: {c:?}");
        assert!(s.decision_id.is_none());
    }

    #[test]
    fn stop_budget_refuses_straight_away() {
        let (s, c) = run(&AppState::default(), &budget(AtLimit::Stop), USD, 1);
        assert_eq!((s.mode, c), (AppMode::Stopped, vec![Change::StoppedAtLimit]));
    }

    #[test]
    fn owner_stop_lasts_until_the_next_period() {
        let b = budget(AtLimit::Hold);
        const DAY: u64 = 86_400_000;
        let prev = AppState { stopped_by_owner: true, period_start_ms: DAY, ..Default::default() };
        let (s, c) = step(&prev, &b, 0, DAY, DAY + 1, || "x".into(), cedar_like);
        assert_eq!((s.mode, c.len()), (AppMode::Stopped, 0));
        // Next day: spend resets and the stop is lifted.
        let (s, _) = step(&s, &b, 0, 2 * DAY, 2 * DAY + 1, || "x".into(), cedar_like);
        assert_eq!(s.mode, AppMode::Normal);
        assert!(!s.stopped_by_owner);
    }

    #[test]
    fn owner_stop_does_not_need_a_budget() {
        const DAY: u64 = 86_400_000;
        let b = budget(AtLimit::Hold);
        let used_up = AppState { stopped_by_owner: true, mode: AppMode::Stopped, spend_bp: 12_000, period_start_ms: DAY, ..Default::default() };
        // The budget is deleted, or there never was one.
        for prev in [used_up, AppState { stopped_by_owner: true, ..Default::default() }] {
            let s = step_without_budget(&prev, DAY + 5, cedar_like);
            assert_eq!((s.mode, s.stopped_by_owner, s.spend_bp), (AppMode::Stopped, true, 0));
            assert_eq!(step_without_budget(&s, DAY + 6, cedar_like), s, "nothing to save again");
            // A budget added later does not lift it either.
            assert_eq!(step(&s, &b, 0, DAY, DAY + 7, || "x".into(), cedar_like).0.mode, AppMode::Stopped);
            let resumed = AppState { stopped_by_owner: false, ..s };
            assert_eq!(step_without_budget(&resumed, DAY + 8, cedar_like).mode, AppMode::Normal);
        }
        // Nor does changing a daily budget into a monthly one.
        let stopped = AppState { stopped_by_owner: true, mode: AppMode::Stopped, since_ms: 5 * DAY + 1, period_start_ms: 5 * DAY, ..Default::default() };
        assert_eq!(step(&stopped, &b, 0, DAY, 5 * DAY + 2, || "x".into(), cedar_like).0.mode, AppMode::Stopped);
    }

    #[test]
    fn zero_limit_counts_as_used_up() {
        assert_eq!(basis_points(0, 0), 10_000);
        assert_eq!(basis_points(USD / 4, USD), 2_500);
    }
}
