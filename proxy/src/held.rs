//! Counts the calls this proxy is holding, per app, and reports the count to
//! the limit service, so the hold sheet can say how many customers are waiting.
//!
//! Each proxy instance reports a gauge ("I hold N calls for app X"), not +1/-1
//! events. The limit service adds up the recent gauges from all instances, so a
//! Lambda that is frozen or killed mid-hold stops counting after a few seconds
//! instead of leaving a stuck number.
//!
//! - While calls are held, each one asks for a report on every pass of its
//!   wait loop; reports for an app go out at most every [`REPORT_EVERY`].
//! - When the last held call for an app leaves, a final report says 0.
//!
//! Reports never delay a released call by more than [`REPORT_TIMEOUT`] and
//! never fail a request: if the limit service is unreachable, the count is
//! simply missing from the dashboard.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use tracing::debug;

/// Shortest gap between two reports for the same app from one instance.
pub const REPORT_EVERY: Duration = Duration::from_secs(2);
/// Longest a report may take.
const REPORT_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Clone)]
pub struct HeldCalls {
    inner: Arc<Inner>,
}

struct Inner {
    http: reqwest::Client,
    url: String,
    api_key: String,
    tenant: String,
    /// Random id for this process (one Lambda execution environment, or one server).
    instance: String,
    counts: Mutex<HashMap<String, u32>>,
    last_report: Mutex<HashMap<String, Instant>>,
}

/// One held call. Dropping it takes the call out of the count.
pub struct HeldGuard {
    inner: Arc<Inner>,
    app: String,
}

impl Drop for HeldGuard {
    fn drop(&mut self) {
        let mut counts = self.inner.counts.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = counts.get_mut(&self.app) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                counts.remove(&self.app);
            }
        }
    }
}

impl HeldCalls {
    pub fn new(http: reqwest::Client, url: String, api_key: String, tenant: String) -> Self {
        Self {
            inner: Arc::new(Inner {
                http,
                url,
                api_key,
                tenant,
                instance: uuid::Uuid::new_v4().to_string(),
                counts: Mutex::default(),
                last_report: Mutex::default(),
            }),
        }
    }

    /// Counts one more held call for `app` until the guard is dropped.
    pub fn enter(&self, app: &str) -> HeldGuard {
        *self.inner.counts.lock().unwrap_or_else(|e| e.into_inner()).entry(app.to_string()).or_insert(0) += 1;
        HeldGuard { inner: self.inner.clone(), app: app.to_string() }
    }

    /// Calls this instance holds for `app` right now.
    pub fn count(&self, app: &str) -> u32 {
        self.inner.counts.lock().unwrap_or_else(|e| e.into_inner()).get(app).copied().unwrap_or(0)
    }

    /// Reports the current count for `app`, unless one went out less than
    /// [`REPORT_EVERY`] ago. A count of 0 is always reported, so the number
    /// drops as soon as the last held call leaves.
    pub async fn report(&self, app: &str) {
        let n = self.count(app);
        {
            let mut last = self.inner.last_report.lock().unwrap_or_else(|e| e.into_inner());
            let recent = last.get(app).is_some_and(|t| t.elapsed() < REPORT_EVERY);
            if n > 0 && recent {
                return;
            }
            if n == 0 {
                // Nothing to clear if this instance never reported the app.
                if last.remove(app).is_none() {
                    return;
                }
            } else {
                last.insert(app.to_string(), Instant::now());
            }
        }
        let body = json!({"tenant": self.inner.tenant, "instance": self.inner.instance, "apps": {app: n}});
        let sent = self
            .inner
            .http
            .post(&self.inner.url)
            .header("x-api-key", &self.inner.api_key)
            .json(&body)
            .timeout(REPORT_TIMEOUT)
            .send()
            .await;
        if let Err(e) = sent.and_then(|r| r.error_for_status()) {
            debug!(app, error = %e, "could not report held calls");
        }
    }
}

/// The limit service's held-calls address, next to its rules address.
pub fn url_beside_rules(rules_url: &str) -> String {
    match rules_url.strip_suffix("/v1/rules") {
        Some(base) => format!("{base}/v1/held"),
        None => format!("{}/v1/held", rules_url.trim_end_matches('/')),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn calls() -> HeldCalls {
        HeldCalls::new(reqwest::Client::new(), "http://127.0.0.1:9/v1/held".into(), "k".into(), "t".into())
    }

    #[test]
    fn guards_count_up_and_down() {
        let h = calls();
        let a = h.enter("bot");
        let b = h.enter("bot");
        let c = h.enter("other");
        assert_eq!(h.count("bot"), 2);
        assert_eq!(h.count("other"), 1);
        drop(a);
        assert_eq!(h.count("bot"), 1);
        drop(b);
        drop(c);
        assert_eq!(h.count("bot"), 0);
        assert_eq!(h.count("other"), 0);
    }

    #[test]
    fn held_url_sits_beside_rules() {
        assert_eq!(url_beside_rules("https://api.example.com/v1/rules"), "https://api.example.com/v1/held");
        assert_eq!(url_beside_rules("http://127.0.0.1:8083/"), "http://127.0.0.1:8083/v1/held");
    }
}
