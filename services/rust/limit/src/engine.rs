//! The limit service at work: every few seconds it reads spend from the cost
//! service, applies budgets and Cedar rules, saves each app's state, and tells
//! the control and notification services about changes.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aq_types::pricing::Prices;
use aq_types::{AppMode, AppRule, Rules};
use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::types::AttributeValue;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Mutex;
use tracing::{info, warn};

use crate::held::HeldCounts;
use crate::policy::{Manage, Policies};
use crate::state::{AppState, Budget, Change, Period, step};

pub const BUDGETS: &str = "budgets";
pub const LIMIT_STATE: &str = "limit_state";
const USD: f64 = 1e9;

pub struct Settings {
    pub cost_url: String,
    pub control_url: String,
    pub notify_url: String,
    pub api_key: String,
    pub tenants: Vec<String>,
    pub tick: Duration,
}

/// A cheaper model to offer at the warning, with what it would save.
#[derive(Debug, Clone, Serialize)]
pub struct Suggestion {
    pub from: String,
    pub to: String,
    /// Percent cheaper per token; `None` if either price is unknown.
    pub input_saving_pct: Option<i64>,
    pub output_saving_pct: Option<i64>,
}

#[derive(Default)]
struct Tenant {
    budgets: BTreeMap<String, Budget>,
    states: BTreeMap<String, AppState>,
    suggestions: BTreeMap<String, Suggestion>,
}

pub struct Engine {
    db: Client,
    http: reqwest::Client,
    policies: Policies,
    prices: Prices,
    pub settings: Settings,
    tenants: Mutex<HashMap<String, Tenant>>,
    /// Calls waiting in proxies right now (reported by the proxies).
    held: Mutex<HeldCounts>,
}

// What the cost service's /v1/spend returns (fields we use).
#[derive(Deserialize)]
struct SpendResp {
    day_start_ms: u64,
    month_start_ms: u64,
    apps: Vec<AppSpend>,
}
#[derive(Deserialize)]
struct AppSpend {
    app: String,
    day_nusd: u64,
    month_nusd: u64,
    models_today: Vec<ModelSpend>,
}
#[derive(Deserialize)]
struct ModelSpend {
    model: String,
}

/// A request to change settings, checked against Cedar first.
#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ManageAction {
    RaiseLimit { add_usd: f64 },
    Stop,
    Resume,
    SwitchModel { from: String, to: Option<String> },
}

#[derive(Debug, Deserialize)]
pub struct ManageRequest {
    pub tenant: String,
    pub app: String,
    pub user: String,
    pub roles: Vec<String>,
    #[serde(flatten)]
    pub action: ManageAction,
}

#[derive(Debug, Serialize)]
pub struct AppView {
    #[serde(flatten)]
    pub state: AppState,
    pub budget: Option<Budget>,
    pub suggestion: Option<Suggestion>,
    /// Calls waiting in proxies for a decision right now (0 unless holding).
    pub waiting_calls: u32,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn budget_for<'a>(budgets: &'a BTreeMap<String, Budget>, app: &str) -> Option<&'a Budget> {
    budgets.get(app).or_else(|| budgets.get("*"))
}

fn saving_pct(old: f64, new: f64) -> Option<i64> {
    (old > 0.0).then(|| ((1.0 - new / old) * 100.0).round() as i64)
}

impl Engine {
    pub async fn new(db: Client, policies: Policies, prices: Prices, settings: Settings) -> anyhow::Result<Self> {
        let engine = Self {
            db,
            http: reqwest::Client::builder().timeout(Duration::from_secs(5)).build()?,
            policies,
            prices,
            settings,
            tenants: Mutex::new(HashMap::new()),
            held: Mutex::new(HeldCounts::default()),
        };
        for t in engine.settings.tenants.clone() {
            let budgets = engine.load::<Budget>(BUDGETS, &t).await?;
            let states = engine.load::<AppState>(LIMIT_STATE, &t).await?;
            let mut map = engine.tenants.lock().await;
            let entry = map.entry(t.clone()).or_default();
            entry.budgets = budgets.into_iter().map(|b| (b.app.clone(), b)).collect();
            entry.states = states.into_iter().map(|s| (s.app.clone(), s)).collect();
            info!(tenant = %t, budgets = entry.budgets.len(), apps = entry.states.len(), "loaded saved limits");
        }
        Ok(engine)
    }

    // --- storage: one JSON document per item, keyed by tenant ---

    async fn load<T: for<'de> Deserialize<'de>>(&self, table: &str, tenant: &str) -> anyhow::Result<Vec<T>> {
        let mut out = Vec::new();
        let mut next = None;
        loop {
            let page = self
                .db
                .query()
                .table_name(table)
                .key_condition_expression("pk = :pk")
                .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
                .set_exclusive_start_key(next)
                .send()
                .await?;
            for item in page.items() {
                if let Some(Ok(v)) = item.get("data").and_then(|d| d.as_s().ok()).map(|s| serde_json::from_str(s)) {
                    out.push(v);
                }
            }
            next = page.last_evaluated_key().cloned();
            if next.is_none() {
                return Ok(out);
            }
        }
    }

    async fn save<T: Serialize>(&self, table: &str, tenant: &str, sk: String, value: &T) -> anyhow::Result<()> {
        self.db
            .put_item()
            .table_name(table)
            .item("pk", AttributeValue::S(tenant.into()))
            .item("sk", AttributeValue::S(sk))
            .item("data", AttributeValue::S(serde_json::to_string(value)?))
            .send()
            .await?;
        Ok(())
    }

    async fn save_state(&self, tenant: &str, s: &AppState) {
        if let Err(e) = self.save(LIMIT_STATE, tenant, format!("APP#{}", s.app), s).await {
            warn!(error = %e, app = %s.app, "could not save limit state");
        }
    }

    // --- the loop ---

    pub async fn run(&self) {
        loop {
            for tenant in &self.settings.tenants {
                if let Err(e) = self.tick(tenant).await {
                    warn!(tenant = %tenant, error = %e, "limit check failed");
                }
            }
            tokio::time::sleep(self.settings.tick).await;
        }
    }

    /// Re-checks every app of a tenant once.
    pub async fn tick(&self, tenant: &str) -> anyhow::Result<()> {
        let url = reqwest::Url::parse_with_params(&format!("{}/v1/spend", self.settings.cost_url), [("tenant", tenant)])?;
        let spend: SpendResp = self
            .http
            .get(url)
            .header("x-api-key", &self.settings.api_key)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let now = now_ms();

        let mut changed: Vec<(AppState, Change, Option<Budget>, Option<Suggestion>)> = Vec::new();
        let mut to_save: Vec<AppState> = Vec::new();
        {
            let mut map = self.tenants.lock().await;
            let t = map.entry(tenant.to_string()).or_default();
            let by_app: BTreeMap<&str, &AppSpend> = spend.apps.iter().map(|a| (a.app.as_str(), a)).collect();
            let apps: BTreeSet<String> = by_app
                .keys()
                .map(|a| a.to_string())
                .chain(t.budgets.keys().filter(|a| a.as_str() != "*").cloned())
                .chain(t.states.keys().cloned())
                .collect();

            for app in apps {
                let prev = t.states.get(&app).cloned().unwrap_or_else(|| AppState { app: app.clone(), ..Default::default() });
                let Some(budget) = budget_for(&t.budgets, &app).cloned() else {
                    // No budget: unrestricted, but keep approved model switches.
                    let s = AppState { mode: AppMode::Normal, hold_until_ms: None, decision_id: None, ..prev.clone() };
                    if s != prev {
                        to_save.push(s.clone());
                    }
                    t.states.insert(app.clone(), s);
                    t.suggestions.remove(&app);
                    continue;
                };
                let a = by_app.get(app.as_str());
                let (spend_nusd, period_start) = match budget.period {
                    Period::Day => (a.map_or(0, |a| a.day_nusd), spend.day_start_ms),
                    Period::Month => (a.map_or(0, |a| a.month_nusd), spend.month_start_ms),
                };
                let (next, changes) = step(
                    &prev,
                    &budget,
                    spend_nusd,
                    period_start,
                    now,
                    || uuid::Uuid::new_v4().to_string(),
                    |bp, stopped| {
                        self.policies.may_call(&app, bp, stopped).unwrap_or_else(|e| {
                            // Fail open: a policy error must not block the customer's app.
                            warn!(error = %e, "policy check failed; allowing");
                            crate::policy::CallDecision { allowed: true, reasons: vec!["policy-error".into()] }
                        })
                    },
                );
                let suggestion = a
                    .and_then(|a| a.models_today.first())
                    .and_then(|m| self.suggest(&m.model, &budget, &next));
                match &suggestion {
                    Some(sug) => t.suggestions.insert(app.clone(), sug.clone()),
                    None => t.suggestions.remove(&app),
                };
                if next != prev {
                    to_save.push(next.clone());
                }
                for c in changes {
                    changed.push((next.clone(), c, Some(budget.clone()), suggestion.clone()));
                }
                t.states.insert(app, next);
            }
        }

        for s in &to_save {
            self.save_state(tenant, s).await;
        }
        for (s, change, budget, suggestion) in changed {
            self.announce(tenant, &s, &change, budget.as_ref(), suggestion.as_ref()).await;
        }
        self.register_pending_decisions(tenant).await;
        Ok(())
    }

    fn suggest(&self, current: &str, budget: &Budget, state: &AppState) -> Option<Suggestion> {
        if state.model_switch.contains_key(current) {
            return None; // already switched
        }
        let to = budget
            .suggest_model
            .clone()
            .filter(|m| m != current)
            .or_else(|| self.prices.cheaper_than(current))?;
        let (old, new) = (self.prices.find(current).map(|p| p.1), self.prices.find(&to).map(|p| p.1));
        let (input_saving_pct, output_saving_pct) = match (old, new) {
            (Some(o), Some(n)) => (saving_pct(o.input, n.input), saving_pct(o.output, n.output)),
            _ => (None, None),
        };
        Some(Suggestion { from: current.to_string(), to, input_saving_pct, output_saving_pct })
    }

    // --- telling other services ---

    async fn post(&self, url: String, body: serde_json::Value) -> bool {
        match self.http.post(&url).header("x-api-key", &self.settings.api_key).json(&body).send().await {
            Ok(r) if r.status().is_success() => true,
            Ok(r) => {
                warn!(%url, status = %r.status(), "call refused");
                false
            }
            Err(e) => {
                warn!(%url, error = %e, "call failed");
                false
            }
        }
    }

    async fn alert(&self, tenant: &str, app: &str, level: &str, kind: &str, message: String, extra: serde_json::Value) {
        let mut body = json!({"tenant": tenant, "app": app, "level": level, "kind": kind, "message": message});
        if let (Some(b), Some(e)) = (body.as_object_mut(), extra.as_object()) {
            b.extend(e.clone());
        }
        self.post(format!("{}/internal/alerts", self.settings.notify_url), body).await;
    }

    async fn announce(&self, tenant: &str, s: &AppState, change: &Change, budget: Option<&Budget>, sug: Option<&Suggestion>) {
        let pct = s.spend_bp as f64 / 100.0;
        let (spent, limit) = (s.spend_nusd as f64 / USD, s.limit_nusd as f64 / USD);
        let period = budget.map_or("", |b| if b.period == Period::Day { "daily" } else { "monthly" });
        info!(tenant, app = %s.app, ?change, pct, "limit change");
        match change {
            Change::Warned => {
                let mut msg = format!("{} has used {pct:.0}% of its {period} AI budget (${spent:.6} of ${limit:.6}).", s.app);
                if let Some(sg) = sug {
                    msg.push_str(&format!(" Switch {} to {}?", sg.from, sg.to));
                }
                self.alert(tenant, &s.app, "warning", "budget_warning", msg, json!({"suggestion": sug})).await;
            }
            Change::Held { decision_id, hold_until_ms } => {
                let msg = format!(
                    "{} reached its {period} AI budget (${limit:.6}). New AI calls are on hold: continue or stop?",
                    s.app
                );
                self.alert(
                    tenant,
                    &s.app,
                    "critical",
                    "limit_hold",
                    msg,
                    json!({"decision_id": decision_id, "hold_until_ms": hold_until_ms}),
                )
                .await;
            }
            Change::StoppedAtLimit => {
                let msg = format!("{} reached its {period} AI budget (${limit:.6}). New AI calls are refused.", s.app);
                self.alert(tenant, &s.app, "critical", "limit_stopped", msg, json!({})).await;
            }
            Change::Released => {
                let msg = format!("{}: AI calls are flowing again.", s.app);
                self.alert(tenant, &s.app, "info", "released", msg, json!({})).await;
            }
        }
    }

    /// Makes sure the control service knows about every hold that needs a decision.
    async fn register_pending_decisions(&self, tenant: &str) {
        let pending: Vec<(AppState, Budget)> = {
            let map = self.tenants.lock().await;
            let Some(t) = map.get(tenant) else { return };
            t.states
                .values()
                .filter(|s| s.mode == AppMode::Holding && !s.decision_registered && s.decision_id.is_some())
                .filter_map(|s| budget_for(&t.budgets, &s.app).map(|b| (s.clone(), b.clone())))
                .collect()
        };
        for (s, b) in pending {
            let ok = self
                .post(
                    format!("{}/internal/decisions", self.settings.control_url),
                    json!({
                        "decision_id": s.decision_id,
                        "tenant": tenant,
                        "app": s.app,
                        "deadline_ms": s.hold_until_ms,
                        "on_timeout": b.on_timeout,
                        "limit_usd": s.limit_nusd as f64 / USD,
                        "spend_usd": s.spend_nusd as f64 / USD,
                    }),
                )
                .await;
            if ok {
                let copy = {
                    let mut map = self.tenants.lock().await;
                    match map.get_mut(tenant).and_then(|t| t.states.get_mut(&s.app)) {
                        Some(st) if st.decision_id == s.decision_id => {
                            st.decision_registered = true;
                            Some(st.clone())
                        }
                        _ => None,
                    }
                };
                if let Some(copy) = copy {
                    self.save_state(tenant, &copy).await;
                }
            }
        }
    }

    // --- reads for the API ---

    pub async fn rules(&self, tenant: &str) -> Rules {
        let map = self.tenants.lock().await;
        let mut apps = BTreeMap::new();
        if let Some(t) = map.get(tenant) {
            for s in t.states.values() {
                if s.mode == AppMode::Normal && s.model_switch.is_empty() {
                    continue;
                }
                let message = match s.mode {
                    AppMode::Holding => Some(format!("AI budget reached for {}; waiting for the owner to continue or stop", s.app)),
                    AppMode::Stopped if s.stopped_by_owner => Some(format!(
                        "AI calls for {} are stopped (owner's choice or their default when nobody answered); resume from the Control page",
                        s.app
                    )),
                    AppMode::Stopped => Some(format!("AI budget reached for {}", s.app)),
                    _ => None,
                };
                apps.insert(
                    s.app.clone(),
                    AppRule { mode: s.mode, hold_until_ms: s.hold_until_ms, model_switch: s.model_switch.clone(), message },
                );
            }
        }
        Rules { generated_ms: now_ms(), apps }
    }

    pub async fn views(&self, tenant: &str) -> (Vec<AppView>, Vec<Budget>) {
        let map = self.tenants.lock().await;
        let Some(t) = map.get(tenant) else { return (vec![], vec![]) };
        let held = self.held.lock().await;
        let now = now_ms();
        let views = t
            .states
            .values()
            .map(|s| AppView {
                state: s.clone(),
                budget: budget_for(&t.budgets, &s.app).cloned(),
                suggestion: t.suggestions.get(&s.app).cloned(),
                waiting_calls: held.waiting(tenant, &s.app, now),
            })
            .collect();
        (views, t.budgets.values().cloned().collect())
    }

    /// A proxy instance's count of held calls per app.
    pub async fn report_held(&self, tenant: &str, instance: &str, apps: &BTreeMap<String, u32>) {
        self.held.lock().await.report(tenant, instance, apps, now_ms());
    }

    // --- changes ---

    pub async fn put_budget(&self, tenant: &str, b: Budget) -> anyhow::Result<()> {
        anyhow::ensure!(!b.app.is_empty() && b.app.len() <= 200, "bad app name");
        anyhow::ensure!((1..=100).contains(&b.warn_pct), "warn_pct must be 1-100");
        anyhow::ensure!((10..=86_400).contains(&b.hold_timeout_s), "hold_timeout_s must be 10-86400");
        self.save(BUDGETS, tenant, format!("BUDGET#{}", b.app), &b).await?;
        self.tenants.lock().await.entry(tenant.into()).or_default().budgets.insert(b.app.clone(), b);
        Ok(())
    }

    pub async fn delete_budget(&self, tenant: &str, app: &str) -> anyhow::Result<()> {
        self.db
            .delete_item()
            .table_name(BUDGETS)
            .key("pk", AttributeValue::S(tenant.into()))
            .key("sk", AttributeValue::S(format!("BUDGET#{app}")))
            .send()
            .await?;
        if let Some(t) = self.tenants.lock().await.get_mut(tenant) {
            t.budgets.remove(app);
        }
        Ok(())
    }

    /// Applies an owner's change after Cedar allows it, then re-checks at once.
    pub async fn manage(&self, req: ManageRequest) -> anyhow::Result<Result<(), String>> {
        let what = match &req.action {
            ManageAction::RaiseLimit { .. } => Manage::RaiseLimit,
            ManageAction::Stop => Manage::Stop,
            ManageAction::Resume => Manage::Resume,
            ManageAction::SwitchModel { .. } => Manage::SwitchModel,
        };
        let roles: Vec<&str> = req.roles.iter().map(String::as_str).collect();
        if !self.policies.may_manage(&req.user, &roles, what, &req.app)? {
            return Ok(Err(format!("{} may not {what:?} for {}", req.user, req.app)));
        }

        let mut save_budget = None;
        let save_state;
        {
            let mut map = self.tenants.lock().await;
            let t = map.entry(req.tenant.clone()).or_default();
            let state = t
                .states
                .entry(req.app.clone())
                .or_insert_with(|| AppState { app: req.app.clone(), ..Default::default() });
            match &req.action {
                ManageAction::RaiseLimit { add_usd } => {
                    if !(add_usd.is_finite() && *add_usd > 0.0 && *add_usd <= 1e6) {
                        return Ok(Err("add_usd must be between 0 and 1,000,000".into()));
                    }
                    let Some(base) = budget_for(&t.budgets, &req.app).cloned() else {
                        return Ok(Err(format!("{} has no budget", req.app)));
                    };
                    // Raising the default would raise every app; give this app its own budget.
                    let b = Budget { app: req.app.clone(), limit_nusd: base.limit_nusd + (add_usd * USD) as u64, ..base };
                    t.budgets.insert(req.app.clone(), b.clone());
                    state.stopped_by_owner = false;
                    save_budget = Some(b);
                }
                ManageAction::Stop => state.stopped_by_owner = true,
                ManageAction::Resume => state.stopped_by_owner = false,
                ManageAction::SwitchModel { from, to } => match to {
                    Some(to) => {
                        state.model_switch.insert(from.clone(), to.clone());
                    }
                    None => {
                        state.model_switch.remove(from);
                    }
                },
            }
            save_state = Some(state.clone());
        }
        if let Some(b) = save_budget {
            self.save(BUDGETS, &req.tenant, format!("BUDGET#{}", b.app), &b).await?;
        }
        if let Some(s) = save_state {
            self.save_state(&req.tenant, &s).await;
        }
        info!(tenant = %req.tenant, app = %req.app, user = %req.user, action = ?req.action, "owner change applied");
        if let Err(e) = self.tick(&req.tenant).await {
            warn!(error = %e, "re-check after change failed; next tick will retry");
        }
        Ok(Ok(()))
    }
}
