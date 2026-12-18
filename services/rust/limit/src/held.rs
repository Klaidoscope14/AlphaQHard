//! Calls waiting in proxies right now, per app.
//!
//! Each proxy instance reports a gauge: "I hold N calls for app X". The total
//! for an app is the sum of the reports from the last [`FRESH_MS`]; an instance
//! that stops reporting (a frozen or killed Lambda) drops out on its own.
//! Kept in memory only: the numbers are only meaningful for a few seconds.

use std::collections::{BTreeMap, HashMap};

/// How long a report counts. Proxies report every few seconds while they hold.
pub const FRESH_MS: u64 = 15_000;

#[derive(Default)]
pub struct HeldCounts {
    /// (tenant, app) -> instance -> (count, reported at)
    by_app: HashMap<(String, String), HashMap<String, (u32, u64)>>,
}

impl HeldCounts {
    /// Records one instance's counts. A count of 0 removes the instance.
    pub fn report(&mut self, tenant: &str, instance: &str, apps: &BTreeMap<String, u32>, now_ms: u64) {
        for (app, &n) in apps {
            let key = (tenant.to_string(), app.clone());
            if n == 0 {
                if let Some(m) = self.by_app.get_mut(&key) {
                    m.remove(instance);
                    if m.is_empty() {
                        self.by_app.remove(&key);
                    }
                }
            } else {
                self.by_app.entry(key).or_default().insert(instance.to_string(), (n, now_ms));
            }
        }
        self.prune(now_ms);
    }

    /// Calls waiting for `app` across all instances, from fresh reports.
    pub fn waiting(&self, tenant: &str, app: &str, now_ms: u64) -> u32 {
        self.by_app
            .get(&(tenant.to_string(), app.to_string()))
            .map(|m| m.values().filter(|(_, at)| now_ms.saturating_sub(*at) <= FRESH_MS).map(|(n, _)| n).sum())
            .unwrap_or(0)
    }

    fn prune(&mut self, now_ms: u64) {
        self.by_app.retain(|_, m| {
            m.retain(|_, (_, at)| now_ms.saturating_sub(*at) <= FRESH_MS);
            !m.is_empty()
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apps(pairs: &[(&str, u32)]) -> BTreeMap<String, u32> {
        pairs.iter().map(|(a, n)| (a.to_string(), *n)).collect()
    }

    #[test]
    fn sums_instances_and_forgets_silent_ones() {
        let mut h = HeldCounts::default();
        h.report("t", "lambda-1", &apps(&[("bot", 1)]), 1_000);
        h.report("t", "lambda-2", &apps(&[("bot", 1)]), 2_000);
        h.report("t", "server", &apps(&[("bot", 10), ("other", 3)]), 2_000);
        assert_eq!(h.waiting("t", "bot", 2_000), 12);
        assert_eq!(h.waiting("t", "other", 2_000), 3);
        assert_eq!(h.waiting("other-tenant", "bot", 2_000), 0);

        // lambda-1 went quiet (frozen): it no longer counts.
        assert_eq!(h.waiting("t", "bot", 1_000 + FRESH_MS + 1), 11);
    }

    #[test]
    fn zero_clears_an_instance_at_once() {
        let mut h = HeldCounts::default();
        h.report("t", "a", &apps(&[("bot", 4)]), 0);
        h.report("t", "b", &apps(&[("bot", 2)]), 0);
        h.report("t", "a", &apps(&[("bot", 0)]), 100);
        assert_eq!(h.waiting("t", "bot", 100), 2);
        h.report("t", "b", &apps(&[("bot", 0)]), 100);
        assert_eq!(h.waiting("t", "bot", 100), 0);
    }

    #[test]
    fn newer_report_replaces_the_old_one() {
        let mut h = HeldCounts::default();
        h.report("t", "a", &apps(&[("bot", 5)]), 0);
        h.report("t", "a", &apps(&[("bot", 2)]), 1_000);
        assert_eq!(h.waiting("t", "bot", 1_000), 2);
    }
}
