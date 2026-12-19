//! Who is calling? Either one of our own services (the internal key) or one
//! customer's proxy (a per-customer key).
//!
//! Customer keys are created by the Account service, which stores only their
//! SHA-256 hash: table `api_keys`, `pk` = `KEY#<hash>`, `sk` = `KEY`, with
//! `tenant` and, once revoked, `revoked` = true.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use sha2::{Digest, Sha256};
use tracing::warn;

pub const API_KEYS: &str = "api_keys";
/// A revoked key stops working within this long.
const REMEMBER_GOOD: Duration = Duration::from_secs(60);
const REMEMBER_BAD: Duration = Duration::from_secs(10);
/// Bounds memory if someone sends many random keys.
const MAX_CACHED: usize = 10_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Caller {
    /// One of our services; may act for any customer.
    Internal,
    /// A customer's proxy; may act for this customer only.
    Tenant(String),
    /// A key that worked until the customer replaced their connection.
    Revoked,
    Unknown,
    /// The key table could not be read; the caller should retry.
    Unavailable,
}

impl Caller {
    pub fn may_act_for(&self, tenant: &str) -> bool {
        match self {
            Caller::Internal => true,
            Caller::Tenant(t) => t == tenant,
            Caller::Revoked | Caller::Unknown | Caller::Unavailable => false,
        }
    }
}

pub fn hash(key: &str) -> String {
    Sha256::digest(key.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

type Cache = HashMap<String, (Instant, Caller)>;

#[derive(Clone)]
pub struct KeyRing {
    db: Client,
    internal_hash: Arc<String>,
    cache: Arc<Mutex<Cache>>,
}

impl KeyRing {
    pub fn new(db: Client, internal_key: &str) -> Self {
        Self { db, internal_hash: Arc::new(hash(internal_key)), cache: Arc::default() }
    }

    /// Identifies the sender of `x-api-key`.
    pub async fn identify(&self, key: Option<&str>) -> Caller {
        let Some(key) = key.filter(|k| !k.is_empty() && k.len() <= 200) else { return Caller::Unknown };
        // Comparing hashes, so timing says nothing about the key itself.
        let h = hash(key);
        if h == *self.internal_hash {
            return Caller::Internal;
        }
        if let Some((at, caller)) = self.cache.lock().unwrap().get(&h) {
            let keep = if matches!(caller, Caller::Tenant(_)) { REMEMBER_GOOD } else { REMEMBER_BAD };
            if at.elapsed() < keep {
                return caller.clone();
            }
        }
        let got = self
            .db
            .get_item()
            .table_name(API_KEYS)
            .key("pk", AttributeValue::S(format!("KEY#{h}")))
            .key("sk", AttributeValue::S("KEY".into()))
            .send()
            .await;
        let caller = match got {
            Ok(out) => out.item.map_or(Caller::Unknown, |it| owner_of(&it)),
            Err(e) => {
                warn!(error = %aws_sdk_dynamodb::error::DisplayErrorContext(&e), "could not look up api key");
                return Caller::Unavailable;
            }
        };
        let mut cache = self.cache.lock().unwrap();
        if cache.len() >= MAX_CACHED {
            cache.clear();
        }
        cache.insert(h, (Instant::now(), caller.clone()));
        caller
    }
}

fn owner_of(item: &HashMap<String, AttributeValue>) -> Caller {
    if item.get("revoked").and_then(|v| v.as_bool().ok()) == Some(&true) {
        return Caller::Revoked;
    }
    item.get("tenant").and_then(|v| v.as_s().ok()).map_or(Caller::Unknown, |t| Caller::Tenant(t.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_matches_the_account_service() {
        // Same value is checked in services/go/account/keys_test.go.
        assert_eq!(hash("aqk_test"), "a91e29c4ced52ae012779059843152d43a8679fd3126b42011bde1a69e977bc2");
    }

    #[test]
    fn a_customer_key_only_acts_for_its_customer() {
        assert!(Caller::Internal.may_act_for("anyone"));
        assert!(Caller::Tenant("a".into()).may_act_for("a"));
        assert!(!Caller::Tenant("a".into()).may_act_for("b"));
        assert!(!Caller::Unknown.may_act_for("a"));
        assert!(!Caller::Unavailable.may_act_for("a"));
    }

    #[test]
    fn revoked_keys_are_told_apart() {
        let mut it = HashMap::from([("tenant".to_string(), AttributeValue::S("a".into()))]);
        assert_eq!(owner_of(&it), Caller::Tenant("a".into()));
        it.insert("revoked".into(), AttributeValue::Bool(true));
        assert_eq!(owner_of(&it), Caller::Revoked);
        assert!(!Caller::Revoked.may_act_for("a"));
        assert_eq!(owner_of(&HashMap::new()), Caller::Unknown);
    }
}
