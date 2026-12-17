//! Keeps a fresh copy of the limit service's rules, fetched in the background.
//!
//! Fail-open: if the limit service cannot be reached, the last known rules stay
//! in force; if none were ever fetched, every app is unrestricted.

use std::sync::Arc;
use std::time::Duration;

use aq_types::Rules;
use tokio::sync::watch;
use tracing::{info, warn};

pub type RulesRx = watch::Receiver<Arc<Rules>>;

pub struct RulesSettings {
    pub url: String,
    pub api_key: String,
    pub tenant_id: String,
    pub interval: Duration,
}

pub fn start(http: reqwest::Client, s: RulesSettings) -> RulesRx {
    let (tx, rx) = watch::channel(Arc::new(Rules::default()));
    tokio::spawn(async move {
        let mut failing = false;
        loop {
            let url = reqwest::Url::parse_with_params(&s.url, [("tenant", s.tenant_id.as_str())]);
            let fetched = match url {
                Ok(url) => http
                    .get(url)
                    .header("x-api-key", &s.api_key)
                    .timeout(Duration::from_secs(3))
                    .send()
                    .await
                    .and_then(|r| r.error_for_status()),
                Err(e) => {
                    warn!(error = %e, "bad rules URL; rules disabled");
                    return;
                }
            };
            match fetched {
                Ok(resp) => match resp.json::<Rules>().await {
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
                    Err(e) => warn!(error = %e, "could not read rules"),
                },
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
    rx
}
