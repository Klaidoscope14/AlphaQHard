//! Turns token counts into money, using `config/prices.json`.
//!
//! Money is kept as whole nano-dollars (1e-9 USD) so totals can be added up
//! exactly in DynamoDB.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::Usage;

/// USD per 1 million tokens.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ModelPrice {
    pub input: f64,
    pub output: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cached_input: Option<f64>,
}

#[derive(Debug, Clone, Default)]
pub struct Prices {
    by_provider: HashMap<String, HashMap<String, ModelPrice>>,
}

impl Prices {
    pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
        let raw: HashMap<String, serde_json::Value> = serde_json::from_str(text)?;
        let mut by_provider = HashMap::new();
        for (provider, models) in raw {
            if provider.starts_with('_') {
                continue; // comments
            }
            by_provider.insert(provider, serde_json::from_value(models)?);
        }
        Ok(Self { by_provider })
    }

    /// Adds or replaces one price.
    pub fn set(&mut self, provider: &str, model: &str, price: ModelPrice) {
        self.by_provider.entry(provider.into()).or_default().insert(model.into(), price);
    }

    /// Provider -> model -> price.
    pub fn all(&self) -> &HashMap<String, HashMap<String, ModelPrice>> {
        &self.by_provider
    }

    /// Price of a model, if known.
    pub fn get(&self, provider: &str, model: &str) -> Option<ModelPrice> {
        self.by_provider.get(provider)?.get(model).copied()
    }

    /// Finds which provider prices this model (first match).
    pub fn find(&self, model: &str) -> Option<(&str, ModelPrice)> {
        self.by_provider
            .iter()
            .find_map(|(prov, models)| models.get(model).map(|p| (prov.as_str(), *p)))
    }

    /// The cheapest other model from the same provider, judged by output price
    /// (output dominates agent bills), if it is cheaper than `model`.
    pub fn cheaper_than(&self, model: &str) -> Option<String> {
        let (provider, current) = self.find(model)?;
        self.by_provider
            .get(provider)?
            .iter()
            .filter(|(m, p)| m.as_str() != model && p.output < current.output)
            .min_by(|a, b| a.1.output.total_cmp(&b.1.output))
            .map(|(m, _)| m.clone())
    }

    /// Cost in nano-dollars, or `None` if we have no price for this model.
    pub fn cost_nusd(&self, provider: &str, model: &str, u: &Usage) -> Option<u64> {
        let p = self.by_provider.get(provider)?.get(model)?;
        let cached = u.cached_tokens.min(u.input_tokens);
        let fresh = u.input_tokens - cached;
        // Price per 1M tokens in USD = price * 1000 nano-dollars per token.
        let nusd = fresh as f64 * p.input * 1000.0
            + cached as f64 * p.cached_input.unwrap_or(p.input) * 1000.0
            // Output already includes hidden reasoning tokens.
            + u.output_tokens as f64 * p.output * 1000.0;
        Some(nusd.round() as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const JSON: &str = r#"{"_note": "x", "hive": {"m": {"input": 0.30, "output": 1.20, "cached_input": 0.006}}}"#;

    #[test]
    fn prices_the_phase0_hive_call() {
        let p = Prices::from_json(JSON).unwrap();
        let u = Usage { input_tokens: 38, output_tokens: 18, reasoning_tokens: 13, cached_tokens: 0 };
        // 38 * 0.30 / 1M + 18 * 1.20 / 1M = 0.0000114 + 0.0000216 = 0.000033 USD
        assert_eq!(p.cost_nusd("hive", "m", &u), Some(33_000));
    }

    #[test]
    fn cached_tokens_use_cached_price() {
        let p = Prices::from_json(JSON).unwrap();
        let u = Usage { input_tokens: 1_000_000, output_tokens: 0, reasoning_tokens: 0, cached_tokens: 1_000_000 };
        assert_eq!(p.cost_nusd("hive", "m", &u), Some(6_000_000)); // $0.006
    }

    #[test]
    fn finds_a_cheaper_model() {
        let p = Prices::from_json(r#"{"hive": {"big": {"input": 1.0, "output": 4.0}, "small": {"input": 0.5, "output": 1.0}}}"#).unwrap();
        assert_eq!(p.cheaper_than("big"), Some("small".to_string()));
        assert_eq!(p.cheaper_than("small"), None);
        assert_eq!(p.cheaper_than("unknown"), None);
    }

    #[test]
    fn unknown_model_has_no_price() {
        let p = Prices::from_json(JSON).unwrap();
        assert_eq!(p.cost_nusd("hive", "other", &Usage::default()), None);
        assert_eq!(p.cost_nusd("openai", "m", &Usage::default()), None);
    }
}
