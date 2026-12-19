//! Model prices: the shared list, plus each customer's own. Own prices live in
//! the `prices` table: `pk` = customer, `sk` = `{provider}#{model}`.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aq_types::pricing::{ModelPrice, Prices};
use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use tokio::sync::Mutex;
use tracing::warn;

pub const PRICES: &str = "prices";
const REMEMBER: Duration = Duration::from_secs(15);

type Cache = HashMap<String, (Instant, Arc<Prices>)>;

#[derive(Clone)]
pub struct PriceBook {
    db: Client,
    shared: Arc<Prices>,
    cache: Arc<Mutex<Cache>>,
}

impl PriceBook {
    pub fn new(db: Client, shared: Prices) -> Self {
        Self { db, shared: Arc::new(shared), cache: Arc::default() }
    }

    /// What this customer pays. If their own prices cannot be read: the last
    /// known, or else the shared list. Good enough to show, not to charge by.
    pub async fn of(&self, tenant: &str) -> Arc<Prices> {
        self.known(tenant).await.unwrap_or_else(|| self.shared.clone())
    }

    /// The same, for counting a call for good: `None` if we cannot tell whether
    /// this customer has prices of their own. Ask again later.
    pub async fn known(&self, tenant: &str) -> Option<Arc<Prices>> {
        let mut cache = self.cache.lock().await;
        if let Some((at, prices)) = cache.get(tenant)
            && at.elapsed() < REMEMBER
        {
            return Some(prices.clone());
        }
        let prices = match self.own(tenant).await {
            Ok(own) if own.is_empty() => self.shared.clone(),
            Ok(own) => {
                let mut p = (*self.shared).clone();
                for (provider, model, price) in own {
                    p.set(&provider, &model, price);
                }
                Arc::new(p)
            }
            Err(e) => {
                warn!(error = %e, tenant, "could not read own prices");
                cache.get(tenant)?.1.clone()
            }
        };
        cache.insert(tenant.to_string(), (Instant::now(), prices.clone()));
        Some(prices)
    }

    /// Only the prices this customer set: (provider, model, price).
    pub async fn own(&self, tenant: &str) -> Result<Vec<(String, String, ModelPrice)>, String> {
        let out = self
            .db
            .query()
            .table_name(PRICES)
            .key_condition_expression("pk = :pk")
            .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
            .send()
            .await
            .map_err(|e| aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())?;
        Ok(out
            .items()
            .iter()
            .filter_map(|i| {
                let (provider, model) = i.get("sk")?.as_s().ok()?.split_once('#')?;
                let price = serde_json::from_str(i.get("data")?.as_s().ok()?).ok()?;
                Some((provider.to_string(), model.to_string(), price))
            })
            .collect())
    }

    /// `None` removes the customer's own price.
    pub async fn set(&self, tenant: &str, provider: &str, model: &str, price: Option<ModelPrice>) -> Result<(), String> {
        let (pk, sk) = (AttributeValue::S(tenant.into()), AttributeValue::S(format!("{provider}#{model}")));
        let shown = |e: String| e;
        match price {
            Some(p) => {
                let data = serde_json::to_string(&p).map_err(|e| e.to_string())?;
                let put = self.db.put_item().table_name(PRICES).item("pk", pk).item("sk", sk).item("data", AttributeValue::S(data));
                put.send().await.map_err(|e| shown(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string()))?;
            }
            None => {
                let del = self.db.delete_item().table_name(PRICES).key("pk", pk).key("sk", sk);
                del.send().await.map_err(|e| shown(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string()))?;
            }
        }
        self.cache.lock().await.remove(tenant);
        Ok(())
    }
}
