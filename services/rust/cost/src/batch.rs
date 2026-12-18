//! Groups usage events so many can be counted in one DynamoDB transaction.
//!
//! Counting one event at a time costs a transaction per event, which caps the
//! cost service at a few dozen events a second (found by the synthetic load
//! test, docs/testing/synthetic-load.md). A batch marks each of its events
//! "costed" (each with its own once-only condition) and adds their totals with
//! one update per minute row, loop and cost test, so the result is exactly as
//! if the events had been applied one after another, in order.
//!
//! Pure code: no database here, so the merging is tested directly.

use std::collections::BTreeMap;

use aq_types::{Usage, UsageEvent};
use aq_types::pricing::Prices;

/// DynamoDB allows at most 100 actions in one transaction.
pub const MAX_ITEMS: usize = 100;
/// The most actions one event can add: its mark, a minute row, a loop, a test.
const PER_EVENT: usize = 4;

/// What a call cost, or `None` if we cannot know: the provider never reported
/// its tokens, or we have no price for the model. A refused call used nothing,
/// so it is free at any price.
pub fn price(prices: &Prices, ev: &UsageEvent) -> Option<u64> {
    if ev.usage_missing {
        None
    } else if ev.usage == Usage::default() {
        Some(0)
    } else {
        prices.cost_nusd(&ev.provider, &ev.model, &ev.usage)
    }
}

/// Additions to one `cost_by_minute` row.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MinuteAdd {
    pub app: String,
    pub version: String,
    pub model: String,
    pub minute: u64,
    pub cost: u64,
    pub requests: u64,
    pub input: u64,
    pub output: u64,
    pub unpriced: u64,
    pub unmeasured: u64,
    pub switched: u64,
    pub cuts: u64,
}

/// Additions to one loop. Plain fields take the last event's values, as
/// applying the events one by one would.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LoopAdd {
    pub app: String,
    pub version: String,
    pub tool: String,
    pub repeats: u32,
    pub first_ms: u64,
    pub last_ms: u64,
    pub cost: u64,
    pub calls: u64,
    pub cuts: u64,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TestAdd {
    pub spent: u64,
    pub finished: u64,
    pub unpriced: u64,
}

/// Events to count together, and what they add. Keys are (tenant, sort key).
#[derive(Debug, Default)]
pub struct Batch<'a> {
    pub events: Vec<(&'a UsageEvent, Option<u64>)>,
    pub minutes: BTreeMap<(String, String), MinuteAdd>,
    pub loops: BTreeMap<(String, String), LoopAdd>,
    pub tests: BTreeMap<(String, String), TestAdd>,
}

pub fn minute_key(ev: &UsageEvent) -> String {
    format!("MIN#{:010}#{}#{}#{}", ev.ts_ms / 60_000, ev.app, ev.version, ev.model)
}

impl<'a> Batch<'a> {
    /// Actions the transaction will hold.
    pub fn items(&self) -> usize {
        self.events.len() + self.minutes.len() + self.loops.len() + self.tests.len()
    }

    /// True if one more event is sure to fit.
    pub fn has_room(&self) -> bool {
        self.items() + PER_EVENT <= MAX_ITEMS
    }

    pub fn add(&mut self, ev: &'a UsageEvent, known: Option<u64>) {
        let cost = known.unwrap_or(0);
        let cut = ev.loop_info.as_ref().is_some_and(|l| l.cut);
        let m = self.minutes.entry((ev.tenant_id.clone(), minute_key(ev))).or_insert_with(|| MinuteAdd {
            app: ev.app.clone(),
            version: ev.version.clone(),
            model: ev.model.clone(),
            minute: ev.ts_ms / 60_000,
            ..MinuteAdd::default()
        });
        m.cost += cost;
        m.requests += 1;
        m.input += ev.usage.input_tokens;
        m.output += ev.usage.output_tokens;
        m.unpriced += u64::from(known.is_none() && !ev.usage_missing);
        m.unmeasured += u64::from(ev.usage_missing);
        m.switched += u64::from(ev.switched_from.is_some() && ev.status < 400);
        m.cuts += u64::from(cut);
        if let Some(l) = &ev.loop_info {
            let e = self
                .loops
                .entry((ev.tenant_id.clone(), format!("LOOP#{}", l.id)))
                .or_insert_with(|| LoopAdd { first_ms: ev.ts_ms, ..LoopAdd::default() });
            // Events can arrive out of call order (ingestion stores a batch's
            // events in parallel), so the latest repeat wins, not the last event.
            if (l.repeats, ev.ts_ms) >= (e.repeats, e.last_ms) {
                e.app.clone_from(&ev.app);
                e.version.clone_from(&ev.version);
                e.tool.clone_from(&l.tool);
                e.repeats = l.repeats;
                e.last_ms = ev.ts_ms;
            }
            e.first_ms = e.first_ms.min(ev.ts_ms);
            e.cost += cost;
            e.calls += u64::from(!l.cut);
            e.cuts += u64::from(l.cut);
        }
        if let Some(t) = &ev.test {
            let e = self.tests.entry((ev.tenant_id.clone(), format!("TEST#{}", t.id))).or_default();
            e.spent += cost;
            e.finished += 1;
            e.unpriced += u64::from(known.is_none() && !ev.usage_missing);
        }
        self.events.push((ev, known));
    }
}

/// Splits events, in order, into batches that each fit one transaction.
pub fn split<'a>(events: &'a [UsageEvent], prices: impl Fn(&UsageEvent) -> Option<u64>) -> Vec<Batch<'a>> {
    let mut out = vec![Batch::default()];
    for ev in events {
        if !out.last().is_some_and(Batch::has_room) {
            out.push(Batch::default());
        }
        let p = prices(ev);
        out.last_mut().expect("never empty").add(ev, p);
    }
    out.retain(|b| !b.events.is_empty());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use aq_types::{LoopInfo, TestInfo};

    const JSON: &str = r#"{"_note": "x", "hive": {"big": {"input": 1.0, "output": 2.0}, "small": {"input": 0.5, "output": 1.0}}}"#;

    fn ev(n: u64, app: &str, model: &str) -> UsageEvent {
        UsageEvent {
            event_id: format!("e{n}"),
            tenant_id: "t".into(),
            app: app.into(),
            version: "v1".into(),
            end_user: None,
            provider: "hive".into(),
            model: model.into(),
            usage: Usage { input_tokens: 1000, output_tokens: 100, reasoning_tokens: 0, cached_tokens: 0 },
            usage_missing: false,
            latency_ms: 1,
            status: 200,
            streamed: false,
            ts_ms: 60_000 * 10 + n,
            finish_reason: None,
            loop_info: None,
            test: None,
            conversation: None,
            switched_from: None,
        }
    }

    fn prices() -> Prices {
        Prices::from_json(JSON).unwrap()
    }

    #[test]
    fn same_minute_row_is_added_once_with_the_sum() {
        let p = prices();
        let evs: Vec<_> = (0..5).map(|n| ev(n, "a", "big")).collect();
        let b = split(&evs, |e| price(&p, e));
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].minutes.len(), 1);
        let m = b[0].minutes.values().next().unwrap();
        // 1000 in x $1/M + 100 out x $2/M = 1,200,000 nano-dollars each.
        assert_eq!((m.requests, m.cost, m.input, m.output, m.minute), (5, 6_000_000, 5000, 500, 10));
        assert_eq!(b[0].items(), 6);
    }

    #[test]
    fn rows_split_by_app_version_model_and_minute() {
        let p = prices();
        let mut later = ev(9, "a", "big");
        later.ts_ms += 60_000;
        let evs = vec![ev(0, "a", "big"), ev(1, "b", "big"), ev(2, "a", "small"), later];
        let b = &split(&evs, |e| price(&p, e))[0];
        assert_eq!(b.minutes.len(), 4);
    }

    #[test]
    fn unpriced_unmeasured_and_switched_are_counted_apart() {
        let p = prices();
        let mut sw = ev(0, "a", "small");
        sw.switched_from = Some("big".into());
        let mut failed = ev(1, "a", "small");
        failed.switched_from = Some("big".into());
        failed.status = 500;
        let unknown = ev(2, "a", "nobody/knows");
        let mut silent = ev(3, "a", "small");
        (silent.usage, silent.usage_missing) = (Usage::default(), true);
        let mut refused = ev(4, "a", "small");
        (refused.usage, refused.status) = (Usage::default(), 429);
        assert_eq!((price(&p, &silent), price(&p, &refused)), (None, Some(0)), "not knowing a cost is not the same as no cost");
        let typo = UsageEvent { usage: Usage::default(), status: 404, ..unknown.clone() };
        assert_eq!(price(&p, &typo), Some(0), "a refused call needs no price");
        let copy = UsageEvent { test: Some(TestInfo { id: "T".into(), ..Default::default() }), ..unknown.clone() };
        let b = &split(std::slice::from_ref(&copy), |e| price(&p, e))[0];
        assert_eq!(b.tests[&("t".into(), "TEST#T".into())], TestAdd { spent: 0, finished: 1, unpriced: 1 });
        let evs = vec![sw, failed, unknown, silent, refused];
        let b = &split(&evs, |e| price(&p, e))[0];
        let small = &b.minutes[&("t".into(), minute_key(&evs[0]))];
        assert_eq!((small.requests, small.unmeasured, small.unpriced, small.cost), (4, 1, 0, 1_200_000));
        assert_eq!(small.switched, 1, "a failed call does not count as switched");
        let un = &b.minutes[&("t".into(), minute_key(&evs[2]))];
        assert_eq!((un.unpriced, un.cost, un.requests), (1, 0, 1));
    }

    #[test]
    fn loops_keep_the_latest_repeat_and_the_first_time_in_any_order() {
        let p = prices();
        let mut evs = Vec::new();
        // Stored out of call order, as parallel ingestion can.
        for (n, cut) in [(1, false), (2, true), (0, false)] {
            let mut e = ev(n, "agent", "big");
            e.loop_info = Some(LoopInfo { id: "L".into(), tool: format!("tool{n}"), repeats: n as u32 + 3, cut });
            evs.push(e);
        }
        let b = &split(&evs, |e| price(&p, e))[0];
        let l = &b.loops[&("t".into(), "LOOP#L".into())];
        assert_eq!((l.first_ms, l.last_ms, l.repeats, l.tool.as_str()), (600_000, 600_002, 5, "tool2"));
        assert_eq!((l.calls, l.cuts, l.cost), (2, 1, 3_600_000));
        assert_eq!(b.minutes.values().next().unwrap().cuts, 1);
    }

    #[test]
    fn tests_add_spend_and_count() {
        let p = prices();
        let mut evs = vec![ev(0, "a", "small"), ev(1, "a", "small")];
        for e in &mut evs {
            e.test = Some(TestInfo { id: "T".into(), copy_of: "x".into(), from: None });
        }
        let b = &split(&evs, |e| price(&p, e))[0];
        assert_eq!(b.tests[&("t".into(), "TEST#T".into())], TestAdd { spent: 1_200_000, finished: 2, unpriced: 0 });
    }

    #[test]
    fn batches_never_exceed_the_transaction_limit() {
        let p = prices();
        // Worst case: every event its own minute row, loop and test.
        let evs: Vec<_> = (0..1000)
            .map(|n| {
                let mut e = ev(n, &format!("app{n}"), "big");
                e.loop_info = Some(LoopInfo { id: format!("L{n}"), tool: "t".into(), repeats: 3, cut: false });
                e.test = Some(TestInfo { id: format!("T{n}"), copy_of: "x".into(), from: None });
                e
            })
            .collect();
        let batches = split(&evs, |e| price(&p, e));
        assert!(batches.iter().all(|b| b.items() <= MAX_ITEMS));
        assert_eq!(batches.iter().map(|b| b.events.len()).sum::<usize>(), 1000, "every event once, none lost");
        // Best case: one row for many events.
        let same: Vec<_> = (0..1000).map(|n| ev(n, "a", "big")).collect();
        let batches = split(&same, |e| price(&p, e));
        let (last, full) = batches.split_last().unwrap();
        assert!(full.iter().all(|b| b.items() <= MAX_ITEMS && b.events.len() == 96), "96 events and their one row a transaction");
        assert_eq!(last.events.len(), 1000 - 96 * full.len());
    }

    #[test]
    fn order_is_kept() {
        let p = prices();
        let evs: Vec<_> = (0..300).map(|n| ev(n, "a", "big")).collect();
        let ids: Vec<_> = split(&evs, |e| price(&p, e)).iter().flat_map(|b| b.events.iter().map(|(e, _)| e.event_id.clone())).collect();
        assert_eq!(ids, evs.iter().map(|e| e.event_id.clone()).collect::<Vec<_>>());
    }
}
