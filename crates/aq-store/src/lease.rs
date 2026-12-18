//! A small lease in DynamoDB, so only one copy of a service does a job that
//! must not be done twice at once (table `leases`, `pk` = `LEASE`, `sk` = job).
//!
//! The holder renews every 5 s. If it dies, another copy takes over when the
//! lease runs out, within about 15 s. A lease is not a perfect lock (a frozen
//! process can wake up late), so every job must also be safe to run twice.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use tracing::{info, warn};

pub const LEASES: &str = "leases";
const LASTS: Duration = Duration::from_secs(15);
const RENEW_EVERY: Duration = Duration::from_secs(5);

#[derive(Clone)]
pub struct Lease {
    db: Client,
    job: String,
    holder: String,
    started: Instant,
    /// Held until this many ms after `started`; 0 = not held.
    until: Arc<AtomicU64>,
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Lease {
    pub fn new(db: Client, job: &str) -> Self {
        Self {
            db,
            job: job.into(),
            holder: uuid::Uuid::new_v4().to_string(),
            started: Instant::now(),
            until: Arc::default(),
        }
    }

    /// Starts trying for the lease in the background, and keeps renewing it.
    pub fn keep(&self) {
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                me.try_once().await;
                tokio::time::sleep(RENEW_EVERY).await;
            }
        });
    }

    pub fn held(&self) -> bool {
        (self.started.elapsed().as_millis() as u64) < self.until.load(Ordering::Relaxed)
    }

    /// Takes or renews the lease. Returns whether this copy holds it.
    pub async fn try_once(&self) -> bool {
        let was = self.held();
        // Counted from before the call, so a slow reply never stretches the lease.
        let until = self.started.elapsed() + LASTS;
        let now = unix_ms();
        let n = |v: u64| AttributeValue::N(v.to_string());
        let got = self
            .db
            .put_item()
            .table_name(LEASES)
            .item("pk", AttributeValue::S("LEASE".into()))
            .item("sk", AttributeValue::S(self.job.clone()))
            .item("holder", AttributeValue::S(self.holder.clone()))
            .item("expires_ms", n(now + LASTS.as_millis() as u64))
            .condition_expression("attribute_not_exists(pk) OR holder = :me OR expires_ms < :now")
            .expression_attribute_values(":me", AttributeValue::S(self.holder.clone()))
            .expression_attribute_values(":now", n(now))
            .send()
            .await;
        match got {
            Ok(_) => {
                self.until.store(until.as_millis() as u64, Ordering::Relaxed);
                if !was {
                    info!(job = %self.job, "this copy is now active");
                }
                true
            }
            Err(e) if e.as_service_error().is_some_and(|s| s.is_conditional_check_failed_exception()) => {
                self.until.store(0, Ordering::Relaxed);
                if was {
                    warn!(job = %self.job, "another copy took over");
                }
                false
            }
            // Could not ask: keep what we have until it runs out by itself.
            Err(e) => {
                warn!(job = %self.job, error = %aws_sdk_dynamodb::error::DisplayErrorContext(&e), "could not renew lease");
                self.held()
            }
        }
    }

    /// Gives the lease up on shutdown, so the other copy starts at once.
    pub async fn release(&self) {
        self.until.store(0, Ordering::Relaxed);
        let _ = self
            .db
            .delete_item()
            .table_name(LEASES)
            .key("pk", AttributeValue::S("LEASE".into()))
            .key("sk", AttributeValue::S(self.job.clone()))
            .condition_expression("holder = :me")
            .expression_attribute_values(":me", AttributeValue::S(self.holder.clone()))
            .send()
            .await;
    }
}
