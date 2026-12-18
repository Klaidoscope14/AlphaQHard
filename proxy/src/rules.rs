//! The limit service's rules, as seen by the proxy.
//!
//! Two ways to keep them fresh:
//! - **Server** (Fargate, laptop): a background task polls every few seconds.
//! - **Lambda**: Lambda freezes between requests, so background tasks stop;
//!   rules are fetched on demand when the cached copy is older than the interval.
//!
//! Fail-open either way: if the limit service cannot be reached, the last known
//! rules stay in force; if none were ever fetched, every app is unrestricted.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aq_types::{AppRule, Rules};
use tokio::sync::{Mutex, watch};
use tracing::{info, warn};

pub struct RulesSettings {
    pub url: String,
    pub api_key: String,
    pub tenant_id: String,
    pub interval: Duration,
}

async fn fetch(http: &reqwest::Client, s: &RulesSettings) -> Result<Rules, String> {
    let url = reqwest::Url::parse_with_params(&s.url, [("tenant", s.tenant_id.as_str())]).map_err(|e| e.to_string())?;
    let resp = http
        .get(url)
        .header("x-api-key", &s.api_key)
        .timeout(Duration::from_secs(3))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    resp.json::<Rules>().await.map_err(|e| e.to_string())
}

/// What happened while waiting for the rules to change.
pub enum Waited {
    /// Something may have changed; look again.
    Recheck,
    /// The full time passed without a change.
    TimedOut,
    /// Rules can no longer be received (fail open).
    Gone,
}

#[derive(Clone)]
pub enum RulesHandle {
    Watch(watch::Receiver<Arc<Rules>>),
    Lazy(Arc<LazyRules>),
}

pub struct LazyRules {
    http: reqwest::Client,
    settings: RulesSettings,
    cache: Mutex<(Option<Instant>, Arc<Rules>)>,
}

impl RulesHandle {
    /// The rule for one app (unrestricted if it has none).
    pub async fn app_rule(&mut self, app: &str) -> AppRule {
        match self {
            RulesHandle::Watch(rx) => rx.borrow_and_update().apps.get(app).cloned().unwrap_or_default(),
            RulesHandle::Lazy(lazy) => lazy.current().await.apps.get(app).cloned().unwrap_or_default(),
        }
    }

    /// Waits up to `max` for the rules to change.
    pub async fn wait(&mut self, max: Duration) -> Waited {
        match self {
            RulesHandle::Watch(rx) => tokio::select! {
                changed = rx.changed() => if changed.is_ok() { Waited::Recheck } else { Waited::Gone },
                _ = tokio::time::sleep(max) => Waited::TimedOut,
            },
            RulesHandle::Lazy(lazy) => {
                let step = lazy.settings.interval.min(max);
                tokio::time::sleep(step).await;
                if step < max { Waited::Recheck } else { Waited::TimedOut }
            }
        }
    }
}

impl LazyRules {
    async fn current(&self) -> Arc<Rules> {
        let mut cache = self.cache.lock().await;
        let stale = cache.0.is_none_or(|at| at.elapsed() >= self.settings.interval);
        if stale {
            match fetch(&self.http, &self.settings).await {
                Ok(rules) => *cache = (Some(Instant::now()), Arc::new(rules)),
                Err(e) => {
                    warn!(error = %e, "limit service unreachable; keeping last rules");
                    cache.0 = Some(Instant::now()); // don't retry on every request
                }
            }
        }
        cache.1.clone()
    }
}

/// Lambda mode: fetch on demand.
pub fn lazy(http: reqwest::Client, settings: RulesSettings) -> RulesHandle {
    RulesHandle::Lazy(Arc::new(LazyRules { http, settings, cache: Mutex::new((None, Arc::new(Rules::default()))) }))
}

/// Server mode: poll in the background.
pub fn start(http: reqwest::Client, s: RulesSettings) -> RulesHandle {
    let (tx, rx) = watch::channel(Arc::new(Rules::default()));
    tokio::spawn(async move {
        let mut failing = false;
        loop {
            match fetch(&http, &s).await {
                Ok(rules) => {
                    if failing {
                        info!("limit service reachable again");
                        failing = false;
                    }
                    // Only wake waiting requests when something actually changed.
                    tx.send_if_modified(|cur| {
                        let changed = cur.apps != rules.apps;
                        if changed {
                            *cur = Arc::new(rules);
                        }
                        changed
                    });
                }
                Err(e) => {
                    if !failing {
                        warn!(error = %e, "limit service unreachable; keeping last rules");
                        failing = true;
                    }
                }
            }
            tokio::time::sleep(s.interval).await;
        }
    });
    RulesHandle::Watch(rx)
}
