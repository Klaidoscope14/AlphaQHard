//! Types shared by the proxy, the ingestion service and the cost service.
//!
//! A [`UsageEvent`] is the only thing the proxy sends to our platform:
//! numbers about one AI request, never the prompt or the answer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One AI request, as counted by the proxy.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UsageEvent {
    /// Unique per request; used to ignore duplicates.
    pub event_id: String,
    /// The customer this request belongs to.
    pub tenant_id: String,
    /// The customer's app that made the request.
    pub app: String,
    /// The customer's product version (release).
    pub version: String,
    /// Optional label for the customer's own end user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_user: Option<String>,
    /// AI provider, e.g. "hive".
    pub provider: String,
    /// Model id as sent to the provider.
    pub model: String,
    #[serde(flatten)]
    pub usage: Usage,
    /// Total time from request received to last byte sent back.
    pub latency_ms: u64,
    /// HTTP status returned by the provider.
    pub status: u16,
    /// Whether the answer was streamed.
    pub streamed: bool,
    /// When the request started, in milliseconds since the Unix epoch.
    pub ts_ms: u64,
}

/// Token counts reported by the provider.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    /// All input tokens, including cached ones.
    pub input_tokens: u64,
    /// All output tokens, including hidden reasoning tokens.
    pub output_tokens: u64,
    /// Part of `output_tokens` spent on hidden reasoning.
    #[serde(default)]
    pub reasoning_tokens: u64,
    /// Part of `input_tokens` served from the provider's cache.
    #[serde(default)]
    pub cached_tokens: u64,
}

impl Usage {
    /// Reads an OpenAI-format `usage` object, as returned by OpenAI-compatible
    /// providers (Hive, OpenAI). Returns `None` if it has no token counts.
    pub fn from_openai(usage: &Value) -> Option<Self> {
        let n = |v: &Value, k: &str| v.get(k).and_then(Value::as_u64);
        let input_tokens = n(usage, "prompt_tokens")?;
        let output_tokens = n(usage, "completion_tokens")?;
        let reasoning_tokens = usage
            .get("completion_tokens_details")
            .and_then(|d| n(d, "reasoning_tokens"))
            .unwrap_or(0);
        let cached_tokens = usage
            .get("prompt_tokens_details")
            .and_then(|d| n(d, "cached_tokens"))
            .unwrap_or(0);
        Some(Self { input_tokens, output_tokens, reasoning_tokens, cached_tokens })
    }
}

/// What the proxy posts to the ingestion service.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EventBatch {
    pub events: Vec<UsageEvent>,
}

/// What the ingestion service answers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IngestResult {
    pub accepted: usize,
    pub duplicates: usize,
    pub rejected: usize,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_hive_usage() {
        // Copied from the Phase 0 Hive test.
        let u = json!({"prompt_tokens": 38, "completion_tokens": 18, "total_tokens": 56,
            "prompt_tokens_details": {"cached_tokens": 0},
            "completion_tokens_details": {"reasoning_tokens": 13}});
        assert_eq!(
            Usage::from_openai(&u),
            Some(Usage { input_tokens: 38, output_tokens: 18, reasoning_tokens: 13, cached_tokens: 0 })
        );
    }

    #[test]
    fn missing_counts_is_none() {
        assert_eq!(Usage::from_openai(&json!({"total_tokens": 5})), None);
    }
}
