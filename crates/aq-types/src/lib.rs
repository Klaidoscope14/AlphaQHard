//! Types shared by the proxy, the ingestion service and the cost service.
//!
//! A [`UsageEvent`] is the only thing the proxy sends to our platform:
//! numbers about one AI request, never the prompt or the answer.

pub mod pricing;
pub mod savings;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Version label of the copied calls a cost test makes. They are real spending,
/// but not part of any release.
pub const TEST_VERSION: &str = "cost-test";

/// Longest app, version or model name we store, in bytes.
pub const MAX_LABEL: usize = 200;

/// Whether a name can be part of a database key.
pub fn label_ok(v: &str) -> bool {
    !v.is_empty() && v.len() <= MAX_LABEL && !v.contains('#')
}

/// The name made fit to store, or `None` if it is empty. The proxy uses this so
/// a call is never left out of the totals because of how it is labelled.
pub fn clean_label(v: &str) -> Option<String> {
    let mut out = String::new();
    for c in v.chars() {
        if out.len() + c.len_utf8() > MAX_LABEL {
            break;
        }
        out.push(if c == '#' { '-' } else { c });
    }
    (!out.is_empty()).then_some(out)
}

/// The start of a text, at most `max` bytes and never half a character.
pub fn clip(v: &str, max: usize) -> &str {
    let mut end = v.len().min(max);
    while !v.is_char_boundary(end) {
        end -= 1;
    }
    &v[..end]
}

/// An agent repeating itself: same tool, same input, same result.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoopInfo {
    /// Fingerprint of the conversation and the repeated step.
    pub id: String,
    /// Name of the repeated tool (several if the loop has several steps).
    pub tool: String,
    /// How many times in a row, so far.
    pub repeats: u32,
    /// Whether this call was refused because of it.
    #[serde(default)]
    pub cut: bool,
}

/// Where a call sits in its conversation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConversationInfo {
    /// Fingerprint of the app, the user and the first question.
    pub id: String,
    /// Answers the conversation already had: 0 on its first call.
    pub step: u32,
}

/// Marks a call the proxy copied for a cost test.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestInfo {
    pub id: String,
    /// Event id of the app's own call that was copied.
    pub copy_of: String,
    /// The model the app uses now, if only the model was changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

/// One AI request, as counted by the proxy.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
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
    /// The model this call asked for, if an owner's switch changed it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub switched_from: Option<String>,
    #[serde(flatten)]
    pub usage: Usage,
    /// The provider did the work but never said how many tokens it used, so
    /// the cost is unknown. Not the same as a call that cost nothing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub usage_missing: bool,
    /// Total time from request received to last byte sent back.
    pub latency_ms: u64,
    /// HTTP status returned by the provider.
    pub status: u16,
    /// Whether the answer was streamed.
    pub streamed: bool,
    /// When the request started, in milliseconds since the Unix epoch.
    pub ts_ms: u64,
    /// Why the answer ended, as the provider reported it ("stop", "length", ...).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finish_reason: Option<String>,
    /// Set from the second time an agent does exactly the same thing.
    #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
    pub loop_info: Option<LoopInfo>,
    /// Set on calls copied for a cost test.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test: Option<TestInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conversation: Option<ConversationInfo>,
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
            .or_else(|| n(usage, "reasoning_tokens")) // where Hive puts it for GLM
            .unwrap_or(0)
            .min(output_tokens); // GLM can report more reasoning than output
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

impl UsageEvent {
    /// Makes every name fit to store (see [`clean_label`]).
    pub fn clean(&mut self) {
        let from = self.test.as_mut().and_then(|t| t.from.as_mut());
        for v in [&mut self.app, &mut self.version, &mut self.model].into_iter().chain(&mut self.switched_from).chain(from) {
            if !label_ok(v) {
                *v = clean_label(v).unwrap_or_else(|| "unknown".into());
            }
        }
        self.shorten();
    }

    /// Cuts the free texts to a size that is safe to store. They are only
    /// shown, so the start is enough, and the call is still counted.
    pub fn shorten(&mut self) {
        for v in [&mut self.end_user, &mut self.finish_reason].into_iter().flatten().chain([&mut self.provider]) {
            if v.len() > MAX_LABEL {
                *v = clip(v, MAX_LABEL).to_string();
            }
        }
    }
}

/// What the ingestion service answers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IngestResult {
    pub accepted: usize,
    pub duplicates: usize,
    pub rejected: usize,
}

/// What an app may do right now, as decided by the limit service.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppMode {
    /// Under budget.
    #[default]
    Normal,
    /// Past the warning level; calls still allowed.
    Warning,
    /// Budget reached; the proxy holds new calls until the owner decides.
    Holding,
    /// Calls refused (budget reached with "stop", or stopped by the owner).
    Stopped,
}

/// Repeats that count as a loop, unless the owner chose another number.
pub const LOOP_REPEATS: u32 = 5;

/// What to do about agents stuck in a loop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoopRule {
    /// Repeats that count as a loop.
    pub at: u32,
    /// Refuse every loop (the owner chose "stop automatically").
    #[serde(default)]
    pub cut_all: bool,
    /// Loops the owner chose to stop, by fingerprint.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cut: Vec<String>,
}

impl Default for LoopRule {
    fn default() -> Self {
        Self { at: LOOP_REPEATS, cut_all: false, cut: vec![] }
    }
}

impl LoopRule {
    pub fn refuses(&self, l: &LoopInfo) -> bool {
        l.repeats >= self.at && (self.cut_all || self.cut.contains(&l.id))
    }
}

/// A running cost test: copy some calls to another model and measure them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestRule {
    pub id: String,
    /// Copy only calls to this model.
    pub from: String,
    pub model: String,
    /// Also try a lower answer limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u64>,
    /// Copy one call in this many, so the sample is spread out (0 or 1: every call).
    #[serde(default)]
    pub one_in: u64,
}

/// Rules the proxy applies to one app.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppRule {
    pub mode: AppMode,
    /// While holding: when the hold ends if nobody decides.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold_until_ms: Option<u64>,
    /// Model replacements the owner approved: requested model -> model to use.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub model_switch: BTreeMap<String, String>,
    /// Short explanation for apps whose calls are held or refused.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// `None`: the customer's default applies.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loops: Option<LoopRule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test: Option<TestRule>,
    /// While holding: calls already waiting, in every proxy together.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub waiting: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// What our platform answers, as `code`, to a proxy whose connection the
/// customer replaced. Any other failure means "carry on with the last rules".
pub const CONNECTION_REPLACED: &str = "connection_replaced";

/// Everything the proxy needs, fetched from the limit service every few seconds.
/// Apps not listed are unrestricted.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rules {
    pub generated_ms: u64,
    pub apps: BTreeMap<String, AppRule>,
    /// Loop rule for apps without their own.
    #[serde(default)]
    pub loops: LoopRule,
    /// Set by the proxy itself: every call is refused, with this explanation.
    #[serde(skip)]
    pub closed: Option<String>,
}

impl Rules {
    /// The rule for one app, with the customer's defaults filled in.
    pub fn for_app(&self, app: &str) -> AppRule {
        if let Some(why) = &self.closed {
            return AppRule { mode: AppMode::Stopped, message: Some(why.clone()), ..Default::default() };
        }
        let mut rule = self.apps.get(app).cloned().unwrap_or_default();
        rule.loops.get_or_insert_with(|| self.loops.clone());
        rule
    }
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
    fn any_name_can_be_made_fit_to_store() {
        for v in ["a#b", &"v".repeat(201), &"é".repeat(150), "#", "fine"] {
            assert!(label_ok(&clean_label(v).unwrap()), "{v}");
        }
        assert_eq!(clean_label("build#12").as_deref(), Some("build-12"));
        assert_eq!(clean_label(""), None);
        let mut ev = UsageEvent { app: "bot".into(), switched_from: Some("x#y".into()), ..Default::default() };
        ev.clean();
        assert_eq!((ev.app.as_str(), ev.version.as_str(), ev.switched_from.as_deref()), ("bot", "unknown", Some("x-y")));
    }

    #[test]
    fn long_texts_are_shortened_not_refused() {
        let mut ev = UsageEvent { end_user: Some("é".repeat(5000)), provider: "p".repeat(900), ..Default::default() };
        ev.shorten();
        assert_eq!((ev.end_user.as_ref().unwrap().len(), ev.provider.len()), (200, 200));
        let mut fine = UsageEvent { end_user: Some("room#5 é".into()), ..Default::default() };
        fine.shorten();
        assert_eq!(fine.end_user.as_deref(), Some("room#5 é"), "nothing else about it changes");
        assert_eq!((clip("aé", 2), clip("", 5)), ("a", ""));
    }

    #[test]
    fn a_closed_connection_refuses_every_app() {
        let r = Rules { closed: Some("replaced".into()), ..Default::default() };
        assert_eq!((r.for_app("any").mode, r.for_app("any").message.as_deref()), (AppMode::Stopped, Some("replaced")));
        // Older services do not send the new field, older proxies do not read it.
        let old: AppRule = serde_json::from_value(json!({"mode": "holding"})).unwrap();
        assert_eq!((old.waiting, serde_json::to_value(&old).unwrap()), (0, json!({"mode": "holding"})));
    }

    #[test]
    fn events_from_older_proxies_still_load() {
        let old = json!({"event_id": "e", "tenant_id": "t", "app": "a", "version": "v", "provider": "hive", "model": "m",
            "input_tokens": 1, "output_tokens": 2, "latency_ms": 3, "status": 200, "streamed": false, "ts_ms": 4});
        let ev: UsageEvent = serde_json::from_value(old).unwrap();
        assert_eq!((ev.usage_missing, ev.switched_from), (false, None));
    }

    #[test]
    fn reads_glm_usage() {
        // A real answer from Hive, 18 Dec 2026.
        let u = json!({"prompt_tokens": 17, "total_tokens": 77, "completion_tokens": 60,
            "prompt_tokens_details": {"cached_tokens": 0}, "reasoning_tokens": 62});
        assert_eq!(
            Usage::from_openai(&u),
            Some(Usage { input_tokens: 17, output_tokens: 60, reasoning_tokens: 60, cached_tokens: 0 })
        );
    }

    #[test]
    fn missing_counts_is_none() {
        assert_eq!(Usage::from_openai(&json!({"total_tokens": 5})), None);
    }
}
