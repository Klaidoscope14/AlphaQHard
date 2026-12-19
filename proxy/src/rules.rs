//! The limit service's rules, as seen by the proxy.
//!
//! Two ways to keep them fresh:
//! - **Server** (Fargate, laptop): a background task polls every few seconds.
//! - **Lambda**: Lambda freezes between requests, so background tasks stop;
//!   rules are fetched on demand. A copy older than the interval is still used
//!   for a few seconds while a new one is fetched, so calls rarely wait. An app
//!   that is held or stopped always waits for the newest rules.
//!
//! Fail-open either way: if the limit service cannot be reached, the last known
//! rules stay in force; if none were ever fetched, every app is unrestricted.
//! The one exception is our platform saying that the customer replaced this
//! connection: then nobody sets this proxy's rules any more, so it refuses calls.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

use aq_types::{AppMode, AppRule, CONNECTION_REPLACED, Rules};
use tokio::sync::{Mutex, watch};
use tracing::{error, info, warn};

use crate::after::After;

/// Rules this old may still be used while new ones are fetched.
const USABLE: Duration = Duration::from_secs(10);
/// For the people who look after the app.
const REPLACED: &str = "this app still uses an Arthos connection that was replaced; connect it again on the Connect page, or remove its OPENAI_BASE_URL setting";
/// How long a call waits for rules: a little longer for the first ones, because
/// without any rules a call goes through unchecked.
const WAIT: Duration = Duration::from_secs(1);
const FIRST_WAIT: Duration = Duration::from_secs(2);

pub struct RulesSettings {
    pub url: String,
    pub api_key: String,
    pub tenant_id: String,
    pub interval: Duration,
}

async fn fetch(http: &reqwest::Client, s: &RulesSettings, most: Duration) -> Result<Rules, String> {
    let url = reqwest::Url::parse_with_params(&s.url, [("tenant", s.tenant_id.as_str())]).map_err(|e| e.to_string())?;
    let resp = http
        .get(url)
        .header("x-api-key", &s.api_key)
        .timeout(most)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        let told = resp.json::<serde_json::Value>().await.unwrap_or_default();
        if told["code"] == CONNECTION_REPLACED {
            error!("the customer replaced this connection; refusing every call");
            return Ok(Rules { closed: Some(REPLACED.into()), ..Default::default() });
        }
        return Err("our key was not accepted".into());
    }
    resp.error_for_status().map_err(|e| e.to_string())?.json::<Rules>().await.map_err(|e| e.to_string())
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
    /// When they were fetched, by the clock on the wall: Lambda can freeze us, and
    /// a stopwatch may stand still meanwhile.
    cache: Mutex<(Option<SystemTime>, Arc<Rules>)>,
    refreshing: AtomicBool,
    after: After,
}

impl RulesHandle {
    /// The rule for one app (unrestricted if it has none).
    pub async fn app_rule(&mut self, app: &str) -> AppRule {
        match self {
            RulesHandle::Watch(rx) => rx.borrow_and_update().for_app(app),
            RulesHandle::Lazy(lazy) => lazy.current(app).await.for_app(app),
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
    async fn current(self: &Arc<Self>, app: &str) -> Arc<Rules> {
        let (at, rules) = self.cache.lock().await.clone();
        // `None` if there are none yet, or the clock was put back.
        let age = at.and_then(|at| at.elapsed().ok());
        if age.is_some_and(|a| a < self.settings.interval) {
            return rules;
        }
        let flowing = matches!(rules.for_app(app).mode, AppMode::Normal | AppMode::Warning);
        if flowing && age.is_some_and(|a| a < USABLE) {
            if !self.refreshing.swap(true, Ordering::Relaxed) {
                let (me, busy) = (self.clone(), self.after.work());
                tokio::spawn(async move {
                    me.refresh(WAIT).await;
                    me.refreshing.store(false, Ordering::Relaxed);
                    drop(busy);
                });
            }
            return rules;
        }
        self.refresh(if at.is_none() { FIRST_WAIT } else { WAIT }).await;
        self.cache.lock().await.1.clone()
    }

    async fn refresh(&self, most: Duration) {
        let got = fetch(&self.http, &self.settings, most).await;
        let mut cache = self.cache.lock().await;
        match got {
            Ok(rules) => *cache = (Some(SystemTime::now()), Arc::new(rules)),
            Err(e) => {
                warn!(error = %e, "limit service unreachable; keeping last rules");
                cache.0 = Some(SystemTime::now()); // don't retry on every request
            }
        }
    }
}

/// Lambda mode: fetch on demand.
pub fn lazy(http: reqwest::Client, settings: RulesSettings, after: After) -> RulesHandle {
    let cache = Mutex::new((None, Arc::new(Rules::default())));
    RulesHandle::Lazy(Arc::new(LazyRules { http, settings, cache, refreshing: AtomicBool::new(false), after }))
}

/// Server mode: poll in the background.
pub fn start(http: reqwest::Client, s: RulesSettings) -> RulesHandle {
    let (tx, rx) = watch::channel(Arc::new(Rules::default()));
    tokio::spawn(async move {
        let mut failing = false;
        loop {
            match fetch(&http, &s, Duration::from_secs(3)).await {
                Ok(rules) => {
                    if failing {
                        info!("limit service reachable again");
                        failing = false;
                    }
                    // Only wake waiting requests when something actually changed.
                    tx.send_if_modified(|cur| {
                        let changed = cur.apps != rules.apps || cur.loops != rules.loops || cur.closed != rules.closed;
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
