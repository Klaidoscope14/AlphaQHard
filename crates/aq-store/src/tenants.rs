//! The list of customers. Kept in the `tenants` table (`pk` = `TENANT`,
//! `sk` = customer id), so a new customer needs no restart.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use tokio::sync::Mutex;
use tracing::warn;

pub const TENANTS: &str = "tenants";
const REMEMBER: Duration = Duration::from_secs(15);

#[derive(Clone)]
pub struct Tenants {
    db: Client,
    /// Always included (the `TENANTS` setting).
    fixed: Vec<String>,
    cache: Arc<Mutex<(Option<Instant>, Vec<String>)>>,
}

impl Tenants {
    /// `fixed`: comma-separated ids.
    pub fn new(db: Client, fixed: &str) -> Self {
        let fixed: Vec<String> = fixed.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        Self { db, cache: Arc::new(Mutex::new((None, fixed.clone()))), fixed }
    }

    /// Every customer. If the table cannot be read, the last known list.
    pub async fn list(&self) -> Vec<String> {
        let mut cache = self.cache.lock().await;
        if cache.0.is_none_or(|at| at.elapsed() >= REMEMBER) {
            match self.read().await {
                Ok(list) => cache.1 = list,
                Err(e) => warn!(error = %e, "could not read the customer list; using the last one"),
            }
            cache.0 = Some(Instant::now());
        }
        cache.1.clone()
    }

    async fn read(&self) -> Result<Vec<String>, String> {
        let mut out = self.fixed.clone();
        let mut next = None;
        loop {
            let page = self
                .db
                .query()
                .table_name(TENANTS)
                .key_condition_expression("pk = :pk")
                .expression_attribute_values(":pk", AttributeValue::S("TENANT".into()))
                .set_exclusive_start_key(next)
                .send()
                .await
                .map_err(|e| aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())?;
            for item in page.items() {
                if let Some(id) = item.get("sk").and_then(|v| v.as_s().ok())
                    && !out.contains(id)
                {
                    out.push(id.clone());
                }
            }
            next = page.last_evaluated_key().cloned();
            if next.is_none() {
                return Ok(out);
            }
        }
    }
}
