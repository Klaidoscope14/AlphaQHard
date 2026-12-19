//! Totals of finished days, kept in memory. Budgets are checked every two
//! seconds and need the month's spend; without this each check would read every
//! minute of the month again.
//!
//! A day's totals are read again after ten minutes, because a proxy can deliver
//! old calls late. Today is always read fresh.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;

use crate::api::{minute_rows, num, text};

pub(crate) const DAY: i64 = 1440;
const KEEP: Duration = Duration::from_secs(600);
/// Calls made just before midnight are still being counted just after it.
const SETTLED_AFTER_MIN: i64 = 15;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Total {
    pub cost_nusd: u64,
    pub switched: u64,
    pub loop_cuts: u64,
}

/// One day's totals per app.
pub(crate) type Apps = BTreeMap<String, Total>;
/// Customer -> first minute of a day -> its totals, and when they were read.
type Kept = HashMap<String, BTreeMap<i64, (Instant, Arc<Apps>)>>;

#[derive(Clone, Default)]
pub struct Days(Arc<Mutex<Kept>>);

/// The first minute that must be read fresh: today, or yesterday right after midnight.
pub(crate) fn fresh_from(today: i64, now: i64, month: i64) -> i64 {
    if now - today < SETTLED_AFTER_MIN { (today - DAY).max(month) } else { today }
}

/// Adds rows up per day, with an empty entry for a day without any.
fn by_day(rows: &[HashMap<String, AttributeValue>], from: i64, to: i64) -> BTreeMap<i64, Apps> {
    let mut out: BTreeMap<i64, Apps> = (from..to).step_by(DAY as usize).map(|d| (d, Apps::new())).collect();
    for row in rows {
        let minute = num(row, "minute") as i64;
        if let Some(day) = out.get_mut(&(from + (minute - from).div_euclid(DAY) * DAY)) {
            let t = day.entry(text(row, "app")).or_default();
            t.cost_nusd += num(row, "cost_nusd");
            t.switched += num(row, "switched");
            t.loop_cuts += num(row, "loop_cuts");
        }
    }
    out
}

impl Days {
    /// Totals of each day from minute `from` up to `to` (both the start of a day).
    pub(crate) async fn totals(&self, db: &Client, tenant: &str, from: i64, to: i64) -> anyhow::Result<Vec<(i64, Arc<Apps>)>> {
        let known = |kept: &Kept| -> BTreeMap<i64, Arc<Apps>> {
            let days = kept.get(tenant).into_iter().flat_map(|d| d.range(from..to));
            days.filter(|(_, (at, _))| at.elapsed() < KEEP).map(|(d, (_, t))| (*d, t.clone())).collect()
        };
        let mut have = known(&self.lock());
        let missing: Vec<i64> = (from..to).step_by(DAY as usize).filter(|d| !have.contains_key(d)).collect();
        if let (Some(first), Some(last)) = (missing.first(), missing.last()) {
            let end = last + DAY;
            let read = by_day(&minute_rows(db, tenant, *first, end - 1).await?, *first, end);
            let now = Instant::now();
            let mut kept = self.lock();
            for days in kept.values_mut() {
                days.retain(|_, (at, _)| at.elapsed() < KEEP);
            }
            kept.retain(|_, days| !days.is_empty());
            let days = kept.entry(tenant.to_string()).or_default();
            for (d, t) in read {
                let t = Arc::new(t);
                days.insert(d, (now, t.clone()));
                have.insert(d, t);
            }
        }
        Ok(have.into_iter().collect())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(minute: i64, app: &str, cost: u64) -> HashMap<String, AttributeValue> {
        HashMap::from([
            ("minute".into(), AttributeValue::N(minute.to_string())),
            ("app".into(), AttributeValue::S(app.into())),
            ("cost_nusd".into(), AttributeValue::N(cost.to_string())),
        ])
    }

    #[test]
    fn rows_land_in_their_own_day() {
        // Days start at local midnight, not at a multiple of 1440.
        let from = 5 * DAY - 330;
        let rows = [row(from, "a", 1), row(from + DAY - 1, "a", 2), row(from + DAY, "a", 4), row(from + DAY, "b", 8), row(from + 3 * DAY, "a", 16)];
        let days = by_day(&rows, from, from + 3 * DAY);
        let cost = |d: i64, app: &str| days[&(from + d * DAY)].get(app).map(|t| t.cost_nusd);
        assert_eq!((cost(0, "a"), cost(1, "a"), cost(1, "b"), cost(2, "a")), (Some(3), Some(4), Some(8), None));
        assert_eq!(days.len(), 3, "a quiet day is remembered too; later rows are left out");
    }

    #[test]
    fn yesterday_is_read_fresh_just_after_midnight() {
        let (month, today) = (0, 3 * DAY);
        assert_eq!(fresh_from(today, today + 2, month), today - DAY);
        assert_eq!(fresh_from(today, today + SETTLED_AFTER_MIN, month), today);
        assert_eq!(fresh_from(0, 2, 0), 0, "never before the month");
    }
}
