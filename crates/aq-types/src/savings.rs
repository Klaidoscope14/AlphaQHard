//! What the cost service answers when asked what an app's calls would cost on
//! other models (`/v1/savings`).

use serde::{Deserialize, Serialize};

/// What a cost test says about a saving.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// Too few calls to say.
    #[default]
    Measuring,
    /// The whole likely range is a saving.
    Cheaper,
    Dearer,
    /// The likely range includes no difference at all.
    Unclear,
}

/// The result of trying a model on copies of the app's own calls.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Measured {
    pub verdict: Verdict,
    pub calls: usize,
    pub saving_pct: f64,
    pub low_pct: f64,
    pub high_pct: f64,
    /// That share of what this group cost.
    pub saving_usd: f64,
    /// `None` until there is a day of calls to project from.
    pub monthly_saving_usd: Option<f64>,
}

/// Another model for the same calls. Without `measured` nothing is known about
/// a saving: models write answers of very different lengths. (On Hive, 18 Dec
/// 2026, GLM used 2 to 4 times DeepSeek's tokens, and cost more.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Alternative {
    pub model: String,
    /// These calls on that model if it used the same tokens, cached as now.
    pub same_length_usd: f64,
    /// Answers may get this many times longer before it costs more, with
    /// nothing cached. `None` if it costs more already.
    pub breaks_even_at_length: Option<f64>,
    /// From the app's newest cost test, if it has had enough calls.
    pub measured: Option<Measured>,
}

impl Alternative {
    pub fn cheaper(&self) -> Option<&Measured> {
        self.measured.as_ref().filter(|m| m.verdict == Verdict::Cheaper)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Group {
    pub app: String,
    pub model: String,
    /// Where its newest call went. Empty from an older cost service.
    #[serde(default)]
    pub provider: String,
    pub calls: u64,
    /// Left out of every figure here: the provider never said what they used.
    pub unmeasured: u64,
    /// Left out too: we have no price for the model.
    pub unpriced: u64,
    /// From this group's first call until now.
    pub hours: f64,
    pub cost_usd: f64,
    pub monthly_cost_usd: Option<f64>,
    pub input_tokens: u64,
    pub cached_tokens: u64,
    pub output_tokens: u64,
    pub output_usd: f64,
    /// The part of the output spent on hidden reasoning.
    pub reasoning_usd: f64,
    pub cut_off: u64,
    pub cut_off_usd: f64,
    /// Every other model from the same provider, cheapest first.
    pub alternatives: Vec<Alternative>,
    /// The one to suggest: measured cheaper, or else worth a cost test.
    pub best: Option<Alternative>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Savings {
    /// How far back the calls go.
    pub days: u64,
    pub groups: Vec<Group>,
}
