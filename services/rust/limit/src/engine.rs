//! The limit service at work: every few seconds it reads spend from the cost
//! service, applies budgets and Cedar rules, saves each app's state, and tells
//! the control and notification services about changes.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aq_types::pricing::Prices;
use aq_types::savings::{Alternative, Group, Savings, Verdict};
use aq_types::{AppMode, AppRule, Rules, label_ok};
use aws_sdk_dynamodb::Client;
use aq_store::lease::Lease;
use aq_store::prices::PriceBook;
use aq_store::tenants::Tenants;
use aws_sdk_dynamodb::types::{AttributeValue, Put, TransactWriteItem};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Mutex;
use tracing::{info, warn};

use crate::held::HeldCounts;
use crate::guard::{Guard, Saved};
use crate::policy::{Manage, Policies};
use crate::state::{AppState, Budget, Change, Period, step, step_without_budget};

pub const BUDGETS: &str = "budgets";
pub const LIMIT_STATE: &str = "limit_state";
const USD: f64 = 1e9;

pub struct Settings {
    pub cost_url: String,
    pub control_url: String,
    pub notify_url: String,
    pub api_key: String,
    /// Customer ids that are always checked, besides those in the database.
    pub tenants: String,
    pub tick: Duration,
}

/// How long an answer from the cost service about savings is used.
const SAVINGS_FRESH: Duration = Duration::from_secs(60);

/// Another model to offer at the warning. The figures come from the cost
/// service, as on the Optimise page, so the two always agree.
#[derive(Debug, Clone, Serialize)]
pub struct Suggestion {
    pub from: String,
    pub to: String,
    /// The calls looked at, and what they cost.
    pub calls: u64,
    pub cost_usd: f64,
    /// The owner chose `to` in the budget; it is offered whatever it costs.
    pub chosen: bool,
    /// What we know about `to`. `None` if we have no price for it.
    pub known: Option<Alternative>,
}

impl Suggestion {
    fn text(&self) -> String {
        let Self { from, to, .. } = self;
        let Some(k) = &self.known else {
            return format!("You chose {to} as the model to switch to; we do not know its price.");
        };
        match &k.measured {
            Some(m) if m.verdict == Verdict::Cheaper => format!(
                "Switch {from} to {to}? A cost test on {} of this app's calls measured {:.0}% less (likely {:.0}% to {:.0}%): ${:.6} of the ${:.6} its last {} calls cost.",
                m.calls, m.saving_pct, m.low_pct, m.high_pct, m.saving_usd, self.cost_usd, self.calls
            ),
            Some(_) => format!("You chose {to} as the model to switch to, but a cost test on this app's calls did not find it cheaper."),
            None if k.breaks_even_at_length.is_some() => {
                format!("{to} has lower prices than {from}, but may write longer answers. Try it on a few calls first: the Optimise page measures both.")
            }
            None => format!("You chose {to} as the model to switch to. By its prices it is probably not cheaper for these calls."),
        }
    }
}

#[derive(Default)]
pub(crate) struct Tenant {
    pub(crate) budgets: BTreeMap<String, Budget>,
    pub(crate) states: BTreeMap<String, AppState>,
    /// Version of each saved state, so two copies never overwrite each other.
    revs: BTreeMap<String, u64>,
    suggestions: BTreeMap<String, Suggestion>,
    pub(crate) guard: Guard,
}

pub struct Engine {
    pub(crate) db: Client,
    http: reqwest::Client,
    policies: Policies,
    pub(crate) prices: PriceBook,
    customers: Tenants,
    pub settings: Settings,
    /// A copy of what is saved, refreshed on every check. DynamoDB is the truth.
    pub(crate) tenants: Mutex<HashMap<String, Tenant>>,
    /// Last savings answer for each tenant.
    savings: Mutex<HashMap<String, (Instant, Vec<Group>)>>,
    /// Checks and changes in this process take turns.
    turn: Mutex<()>,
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
    /// Calls that used tokens we have no price for.
    #[serde(default)]
    unpriced: u64,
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
    /// Set when this answers a hold. Applied at most once, and only while the
    /// app is still waiting for this very decision.
    #[serde(default)]
    pub decision_id: Option<String>,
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

/// New state, what happened, and what the alert needs.
type Update = (AppState, Vec<Change>, Option<Budget>, Option<Suggestion>);

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn budget_for<'a>(budgets: &'a BTreeMap<String, Budget>, app: &str) -> Option<&'a Budget> {
    budgets.get(app).or_else(|| budgets.get("*"))
}

/// Today's calls that this app's budget cannot see, if any.
fn unpriced_calls(a: &AppSpend) -> Option<Change> {
    let without: Vec<_> = a.models_today.iter().filter(|m| m.unpriced > 0).collect();
    let calls = without.iter().map(|m| m.unpriced).sum();
    (calls > 0).then(|| Change::Unpriced { calls, models: without.iter().map(|m| m.model.clone()).collect() })
}

/// The switch to offer: for the app's most expensive model today that has one.
fn suggest(groups: &[Group], app: &str, models_today: &[String], budget: &Budget, switched: &BTreeMap<String, String>) -> Option<Suggestion> {
    models_today.iter().filter(|m| !switched.contains_key(*m)).find_map(|from| {
        let g = groups.iter().find(|g| g.app == app && g.model == *from && g.calls > 0)?;
        let (to, chosen, known) = match budget.suggest_model.as_ref().filter(|m| *m != from) {
            Some(own) => (own.clone(), true, g.alternatives.iter().find(|a| a.model == *own).cloned()),
            None => (g.best.as_ref()?.model.clone(), false, g.best.clone()),
        };
        Some(Suggestion { from: from.clone(), to, calls: g.calls, cost_usd: g.cost_usd, chosen, known })
    })
}

impl Engine {
    pub async fn new(db: Client, policies: Policies, prices: Prices, settings: Settings) -> anyhow::Result<Self> {
        let engine = Self {
            customers: Tenants::new(db.clone(), &settings.tenants),
            http: reqwest::Client::builder().timeout(Duration::from_secs(5)).build()?,
            policies,
            prices: PriceBook::new(db.clone(), prices),
            db,
            settings,
            tenants: Mutex::new(HashMap::new()),
            savings: Mutex::new(HashMap::new()),
            held: Mutex::new(HeldCounts::default()),
            turn: Mutex::new(()),
        };
        for t in engine.customers.list().await {
            engine.refresh(&t).await?;
            info!(tenant = %t, "loaded saved limits");
        }
        Ok(engine)
    }

    // --- storage: one JSON document per item, keyed by tenant ---

    /// Every saved document with its version (0 = saved before versions existed).
    async fn load<T: for<'de> Deserialize<'de>>(&self, table: &str, tenant: &str) -> anyhow::Result<Vec<(T, u64)>> {
        let mut out = Vec::new();
        let mut next = None;
        loop {
            let page = self
                .db
                .query()
                .table_name(table)
                .key_condition_expression("pk = :pk")
                .expression_attribute_values(":pk", AttributeValue::S(tenant.into()))
                .consistent_read(true)
                .set_exclusive_start_key(next)
                .send()
                .await?;
            for item in page.items() {
                let rev = item.get("rev").and_then(|v| v.as_n().ok()).and_then(|n| n.parse().ok()).unwrap_or(0);
                if let Some(Ok(v)) = item.get("data").and_then(|d| d.as_s().ok()).map(|s| serde_json::from_str(s)) {
                    out.push((v, rev));
                }
            }
            next = page.last_evaluated_key().cloned();
            if next.is_none() {
                return Ok(out);
            }
        }
    }

    /// Replaces this copy's view with what is saved.
    pub(crate) async fn refresh(&self, tenant: &str) -> anyhow::Result<()> {
        let budgets = self.load::<Budget>(BUDGETS, tenant).await?;
        let states = self.load::<AppState>(LIMIT_STATE, tenant).await?;
        let guard = self.load_guard(tenant).await?;
        let mut map = self.tenants.lock().await;
        let t = map.entry(tenant.to_string()).or_default();
        t.budgets = budgets.into_iter().map(|(b, _)| (b.app.clone(), b)).collect();
        t.revs = states.iter().map(|(s, rev)| (s.app.clone(), *rev)).collect();
        t.guard = guard;
        t.states = states.into_iter().map(|(s, _)| (s.app.clone(), s)).collect();
        Ok(())
    }

    fn budget_put(tenant: &str, b: &Budget) -> anyhow::Result<Put> {
        Ok(Put::builder()
            .table_name(BUDGETS)
            .item("pk", AttributeValue::S(tenant.into()))
            .item("sk", AttributeValue::S(format!("BUDGET#{}", b.app)))
            .item("data", AttributeValue::S(serde_json::to_string(b)?))
            .build()?)
    }

    /// Saves a state (and optionally a budget with it, both or neither) if no
    /// other copy saved this app since we read it. Returns whether it was saved.
    async fn save_state(&self, tenant: &str, s: &AppState, budget: Option<&Budget>) -> anyhow::Result<bool> {
        let rev = self.tenants.lock().await.get(tenant).and_then(|t| t.revs.get(&s.app).copied()).unwrap_or(0);
        let n = |v: u64| AttributeValue::N(v.to_string());
        let mut put = Put::builder()
            .table_name(LIMIT_STATE)
            .item("pk", AttributeValue::S(tenant.into()))
            .item("sk", AttributeValue::S(format!("APP#{}", s.app)))
            .item("data", AttributeValue::S(serde_json::to_string(s)?))
            .item("rev", n(rev + 1));
        put = if rev == 0 {
            put.condition_expression("attribute_not_exists(rev)")
        } else {
            put.condition_expression("rev = :rev").expression_attribute_values(":rev", n(rev))
        };
        let mut write = self.db.transact_write_items().transact_items(TransactWriteItem::builder().put(put.build()?).build());
        if let Some(b) = budget {
            write = write.transact_items(TransactWriteItem::builder().put(Self::budget_put(tenant, b)?).build());
        }
        match write.send().await {
            Ok(_) => {
                let mut map = self.tenants.lock().await;
                let t = map.entry(tenant.to_string()).or_default();
                t.revs.insert(s.app.clone(), rev + 1);
                t.states.insert(s.app.clone(), s.clone());
                if let Some(b) = budget {
                    t.budgets.insert(b.app.clone(), b.clone());
                }
                Ok(true)
            }
            // Someone else saved first, or is saving right now.
            Err(e) if e.as_service_error().is_some_and(|e| e.is_transaction_canceled_exception()) => Ok(false),
            Err(e) => Err(anyhow::anyhow!(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())),
        }
    }

    // --- the loop ---

    pub async fn run(&self, lease: Lease) {
        loop {
            for tenant in &self.customers.list().await {
                if let Err(e) = self.tick(tenant, lease.held()).await {
                    warn!(tenant = %tenant, error = %e, "limit check failed");
                }
            }
            tokio::time::sleep(self.settings.tick).await;
        }
    }

    /// Re-reads what is saved and, if `decide`, re-checks every app once.
    /// The standby copy only re-reads, so its answers stay fresh.
    pub async fn tick(&self, tenant: &str, decide: bool) -> anyhow::Result<()> {
        let _turn = self.turn.lock().await;
        // First, so rules stay fresh even when the cost service is down.
        self.refresh(tenant).await?;
        // Separate from budgets: a problem here must not stop budget checks.
        if decide && let Err(e) = self.check_guard(tenant).await {
            warn!(tenant, error = %e, "loop and test check failed; will retry");
        }
        let spend: SpendResp = self.ask_cost("/v1/spend", &[("tenant", tenant)]).await?;
        let now = now_ms();

        let mut updates: Vec<Update> = Vec::new();
        // Apps at their warning level, with today's models, dearest first.
        let mut warned = Vec::new();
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
                let may_call = |bp, stopped| {
                    self.policies.may_call(&app, bp, stopped).unwrap_or_else(|e| {
                        // Fail open: a policy error must not block the customer's app.
                        warn!(error = %e, "policy check failed; allowing");
                        crate::policy::CallDecision { allowed: true, reasons: vec!["policy-error".into()] }
                    })
                };
                let Some(budget) = budget_for(&t.budgets, &app).cloned() else {
                    let s = step_without_budget(&prev, now, may_call);
                    t.suggestions.remove(&app);
                    if s != prev {
                        updates.push((s, vec![], None, None));
                    }
                    continue;
                };
                let a = by_app.get(app.as_str());
                let (spend_nusd, period_start) = match budget.period {
                    Period::Day => (a.map_or(0, |a| a.day_nusd), spend.day_start_ms),
                    Period::Month => (a.map_or(0, |a| a.month_nusd), spend.month_start_ms),
                };
                let (mut next, mut changes) =
                    step(&prev, &budget, spend_nusd, period_start, now, || uuid::Uuid::new_v4().to_string(), may_call);
                if let Some(c) = a.and_then(|a| unpriced_calls(a)).filter(|_| next.unpriced_day != Some(spend.day_start_ms)) {
                    next.unpriced_day = Some(spend.day_start_ms);
                    changes.push(c);
                }
                if next.mode == AppMode::Warning {
                    let models: Vec<String> = a.map(|a| a.models_today.iter().map(|m| m.model.clone()).collect()).unwrap_or_default();
                    warned.push((app.clone(), budget.clone(), next.model_switch.clone(), models));
                } else {
                    t.suggestions.remove(&app);
                }
                if next != prev {
                    updates.push((next, changes, Some(budget), None));
                }
            }
        }
        if !warned.is_empty() {
            // An alert must rest on today's figures, not on a minute-old answer.
            let alerting = updates.iter().any(|(_, changes, ..)| changes.contains(&Change::Warned));
            let groups = self.savings(tenant, alerting).await;
            let mut map = self.tenants.lock().await;
            let t = map.entry(tenant.to_string()).or_default();
            for (app, budget, switched, models) in warned {
                match suggest(&groups, &app, &models, &budget, &switched) {
                    Some(sug) => t.suggestions.insert(app, sug),
                    None => t.suggestions.remove(&app),
                };
            }
            for (s, _, _, suggestion) in &mut updates {
                *suggestion = t.suggestions.get(&s.app).cloned();
            }
        }
        if !decide {
            return Ok(());
        }

        for (s, changes, budget, suggestion) in updates {
            // Alert only about changes this copy saved, so no alert goes out twice.
            if !self.save_state(tenant, &s, None).await? {
                continue; // another copy got there first; the next check starts from its result
            }
            for change in changes {
                self.announce(tenant, &s, &change, budget.as_ref(), suggestion.as_ref()).await;
            }
        }
        self.register_pending_decisions(tenant).await;
        Ok(())
    }

    // --- asking the cost service ---

    pub(crate) async fn ask_cost<T: for<'de> Deserialize<'de>>(&self, path: &str, query: &[(&str, &str)]) -> anyhow::Result<T> {
        let url = reqwest::Url::parse_with_params(&format!("{}{path}", self.settings.cost_url), query)?;
        Ok(self.http.get(url).header("x-api-key", &self.settings.api_key).send().await?.error_for_status()?.json().await?)
    }

    /// What each app's calls would cost on other models. Empty if the cost
    /// service cannot say: a warning must go out even without a suggestion.
    /// `ask_again`: do not use a recent answer.
    pub(crate) async fn savings(&self, tenant: &str, ask_again: bool) -> Vec<Group> {
        if !ask_again
            && let Some((at, groups)) = self.savings.lock().await.get(tenant)
            && at.elapsed() < SAVINGS_FRESH
        {
            return groups.clone();
        }
        match self.ask_cost::<Savings>("/v1/savings", &[("tenant", tenant)]).await {
            Ok(s) => {
                self.savings.lock().await.insert(tenant.into(), (Instant::now(), s.groups.clone()));
                s.groups
            }
            Err(e) => {
                warn!(tenant, error = %e, "no savings figures from the cost service");
                vec![]
            }
        }
    }

    /// See [`no_price`].
    pub(crate) async fn price_problem(&self, tenant: &str, app: &str, from: &str, to: &str) -> Option<String> {
        let groups = self.savings(tenant, false).await;
        no_price(&*self.prices.of(tenant).await, &groups, (app, from, to))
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

    pub(crate) async fn alert(&self, tenant: &str, app: &str, level: &str, kind: &str, message: String, extra: serde_json::Value) {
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
                    msg.push_str(&format!(" {}", sg.text()));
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
            Change::Unpriced { calls, models } => {
                let more = if models.len() > 3 { " and others" } else { "" };
                let msg = format!(
                    "{}: {calls} AI calls today used a model we have no price for ({}{more}). They count as $0, so the {period} budget cannot stop them. Add the price on the Settings page.",
                    s.app,
                    models[..models.len().min(3)].join(", ")
                );
                self.alert(tenant, &s.app, "warning", "unpriced", msg, json!({"models": models})).await;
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
                        "period_start_ms": s.period_start_ms,
                        "limit_usd": s.limit_nusd as f64 / USD,
                        "spend_usd": s.spend_nusd as f64 / USD,
                    }),
                )
                .await;
            if ok {
                // If this is not saved, the next check registers it again, which is harmless.
                let done = AppState { decision_registered: true, ..s };
                if let Err(e) = self.save_state(tenant, &done, None).await {
                    warn!(error = %e, app = %done.app, "could not note the registered decision");
                }
            }
        }
    }

    // --- reads for the API ---

    pub async fn rules(&self, tenant: &str) -> Rules {
        let map = self.tenants.lock().await;
        let held = self.held.lock().await;
        let mut apps: BTreeMap<String, AppRule> = BTreeMap::new();
        let mut loops = Default::default();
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
                    AppRule {
                        mode: s.mode,
                        hold_until_ms: s.hold_until_ms,
                        model_switch: s.model_switch.clone(),
                        message,
                        waiting: if s.mode == AppMode::Holding { held.waiting(tenant, &s.app, now_ms()) } else { 0 },
                        ..Default::default()
                    },
                );
            }
            let (default, own) = t.guard.loop_rules(now_ms());
            loops = default;
            for (app, rule) in own {
                apps.entry(app).or_default().loops = Some(rule);
            }
            for (app, test) in t.guard.test_rules() {
                apps.entry(app).or_default().test = Some(test);
            }
        }
        Rules { generated_ms: now_ms(), apps, loops, ..Default::default() }
    }

    /// For the dashboard. Reads what is saved first, so people see the effect of
    /// the button they just pressed, whichever copy answers.
    pub async fn views(&self, tenant: &str) -> (Vec<AppView>, Vec<Budget>) {
        {
            let _turn = self.turn.lock().await;
            if let Err(e) = self.refresh(tenant).await {
                warn!(error = %e, "could not refresh; showing the last known state");
            }
        }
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
                // Only while holding: each copy of this service hears some of the
                // reports, so a count can outlive the hold by a few seconds.
                waiting_calls: if s.mode == AppMode::Holding { held.waiting(tenant, &s.app, now) } else { 0 },
            })
            .collect();
        (views, t.budgets.values().cloned().collect())
    }

    /// A proxy instance's count of held calls per app.
    pub async fn report_held(&self, tenant: &str, instance: &str, apps: &BTreeMap<String, u32>) {
        self.held.lock().await.report(tenant, instance, apps, now_ms());
    }

    // --- changes ---

    /// May this person do this? A policy error refuses: people can try again.
    pub fn may(&self, user: &str, roles: &[String], what: Manage, app: &str) -> bool {
        let roles: Vec<&str> = roles.iter().map(String::as_str).collect();
        self.policies.may_manage(user, &roles, what, app).unwrap_or(false)
    }

    async fn own_budget(&self, tenant: &str, app: &str) -> anyhow::Result<Option<Budget>> {
        Ok(self.load::<Budget>(BUDGETS, tenant).await?.into_iter().map(|(b, _)| b).find(|b| b.app == app))
    }

    pub async fn put_budget(&self, tenant: &str, user: &str, b: Budget) -> anyhow::Result<()> {
        if let Some(why) = budget_problem(&b) {
            anyhow::bail!(why);
        }
        let before = self.own_budget(tenant, &b.app).await?;
        let put = Self::budget_put(tenant, &b)?;
        self.db.put_item().table_name(BUDGETS).set_item(Some(put.item)).send().await?;
        let app = b.app.clone();
        self.note(tenant, user, &app, budget_summary(&b), Some(Saved::Budget { budget: before }), Some(Saved::Budget { budget: Some(b) }))
            .await;
        Ok(())
    }

    pub async fn delete_budget(&self, tenant: &str, user: &str, app: &str) -> anyhow::Result<()> {
        let before = self.own_budget(tenant, app).await?;
        self.db
            .delete_item()
            .table_name(BUDGETS)
            .key("pk", AttributeValue::S(tenant.into()))
            .key("sk", AttributeValue::S(format!("BUDGET#{app}")))
            .send()
            .await?;
        if before.is_some() {
            let summary = format!("Budget for {} deleted", who(app));
            self.note(tenant, user, app, summary, Some(Saved::Budget { budget: before }), Some(Saved::Budget { budget: None })).await;
        }
        Ok(())
    }

    /// Applies an owner's change after Cedar allows it, then re-checks at once.
    /// `Ok(Ok(false))` means the decision it answers is no longer open.
    pub async fn manage(&self, req: ManageRequest) -> anyhow::Result<Result<bool, String>> {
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
        // Only a switch needs the savings figures: a Stop must not wait for them.
        if let ManageAction::SwitchModel { from, to: Some(to) } = &req.action
            && let Some(why) = self.price_problem(&req.tenant, &req.app, from, to).await
        {
            return Ok(Err(why));
        }

        let mut history = None;
        for _ in 0..5 {
            let _turn = self.turn.lock().await;
            self.refresh(&req.tenant).await?;
            let (state, budgets) = {
                let map = self.tenants.lock().await;
                let t = &map[&req.tenant]; // refresh always adds it
                (t.states.get(&req.app).cloned(), t.budgets.clone())
            };
            let state = state.unwrap_or_else(|| AppState { app: req.app.clone(), ..Default::default() });
            if req.decision_id.is_some() && req.decision_id != state.decision_id {
                return Ok(Ok(false));
            }
            let before = (state.model_switch.clone(), budgets.get(&req.app).cloned());
            let (next, budget) = match changed_by(&req.action, &req.app, state, &budgets) {
                Ok(v) => v,
                Err(why) => return Ok(Err(why)),
            };
            if self.save_state(&req.tenant, &next, budget.as_ref()).await? {
                history = Some(history_of(&req, before, budget));
                break;
            }
        }
        let Some((summary, before, after)) = history else {
            anyhow::bail!("this app's limits are changing right now; try again");
        };
        let predicted = match &req.action {
            ManageAction::SwitchModel { from, to: Some(to) } => self.predict(&req.tenant, &req.app, from, to).await,
            _ => None,
        };
        self.note_with(&req.tenant, &req.user, &req.app, summary, before, after, predicted).await;
        info!(tenant = %req.tenant, app = %req.app, user = %req.user, action = ?req.action, "owner change applied");
        if let Err(e) = self.tick(&req.tenant, true).await {
            warn!(error = %e, "re-check after change failed; next check will retry");
        }
        Ok(Ok(true))
    }
}

/// Why a budget cannot be saved, if it cannot. Undo restores old budgets
/// directly, so a budget saved before a rule was added can still come back.
fn budget_problem(b: &Budget) -> Option<&'static str> {
    if !label_ok(&b.app) {
        Some("the app name must be 1 to 200 characters, without '#'")
    } else if b.limit_nusd == 0 {
        // Same rule as the dashboard. A $0 budget for "*" would hold every app at once.
        Some("the limit must be more than $0; to block an app, use Stop")
    } else if !(1..=100).contains(&b.warn_pct) {
        Some("warn_pct must be 1-100")
    } else if !(10..=86_400).contains(&b.hold_timeout_s) {
        Some("hold_timeout_s must be 10-86400")
    } else {
        None
    }
}

/// Why `app` may not be moved from one model to another, if it may not. Calls
/// on a model without a price would look free (found by the seeded edge cases).
/// Only the price of the provider these calls go to counts. We know it from the
/// app's calls this week, or else the customer's; before any call, any price will do.
fn no_price(prices: &Prices, groups: &[Group], (app, from, to): (&str, &str, &str)) -> Option<String> {
    let nearest = groups.iter().filter(|g| !g.provider.is_empty()).max_by_key(|g| (g.app == app, g.app == app && g.model == from));
    let (known, at) = match nearest {
        Some(g) => (prices.get(&g.provider, to).is_some(), format!(" at {}", g.provider)),
        None => (prices.find(to).is_some(), String::new()),
    };
    (!known).then(|| format!("there is no price for {to}{at}; add it on the Settings page first"))
}

fn who(app: &str) -> &str {
    if app == "*" { "all other apps" } else { app }
}

fn budget_summary(b: &Budget) -> String {
    let period = if b.period == Period::Day { "day" } else { "month" };
    format!("Budget for {}: ${} a {period}", who(&b.app), b.limit_nusd as f64 / USD)
}

/// How an owner's change is written down, and how to put it back.
fn history_of(
    req: &ManageRequest,
    (switches, own_budget): (BTreeMap<String, String>, Option<Budget>),
    raised: Option<Budget>,
) -> (String, Option<Saved>, Option<Saved>) {
    let app = &req.app;
    match &req.action {
        ManageAction::RaiseLimit { .. } => {
            let summary = raised.as_ref().map(budget_summary).unwrap_or_default() + " (continued)";
            (summary, Some(Saved::Budget { budget: own_budget }), Some(Saved::Budget { budget: raised }))
        }
        ManageAction::Stop => (format!("Stopped AI calls for {app}"), None, None),
        ManageAction::Resume => (format!("Resumed AI calls for {app}"), None, None),
        ManageAction::SwitchModel { from, to } => {
            let summary = match to {
                Some(to) => format!("{app}: use {to} instead of {from}"),
                None => format!("{app}: back to {from}"),
            };
            let saved = |to| Some(Saved::Switch { from: from.clone(), to });
            (summary, saved(switches.get(from).cloned()), saved(to.clone()))
        }
    }
}

/// What an owner's change does to an app's state, and to its budget if any.
fn changed_by(
    action: &ManageAction,
    app: &str,
    mut state: AppState,
    budgets: &BTreeMap<String, Budget>,
) -> Result<(AppState, Option<Budget>), String> {
    let mut budget = None;
    match action {
        ManageAction::RaiseLimit { add_usd } => {
            if !(add_usd.is_finite() && *add_usd > 0.0 && *add_usd <= 1e6) {
                return Err("add_usd must be between 0 and 1,000,000".into());
            }
            let Some(base) = budget_for(budgets, app).cloned() else {
                return Err(format!("{app} has no budget"));
            };
            // Raising the default would raise every app; give this app its own budget.
            budget = Some(Budget { app: app.into(), limit_nusd: base.limit_nusd + (add_usd * USD) as u64, ..base });
            // Start afresh: if the raise was too small, the next check holds
            // again and asks a new question instead of waiting for nobody.
            state.stopped_by_owner = false;
            state.mode = AppMode::Normal;
            state.decision_id = None;
            state.decision_registered = false;
            state.hold_until_ms = None;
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
    Ok((state, budget))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::CallDecision;
    use crate::state::{AtLimit, OnTimeout};

    fn budget(app: &str, limit_nusd: u64) -> Budget {
        Budget {
            app: app.into(),
            period: Period::Month,
            limit_nusd,
            warn_pct: 80,
            at_limit: AtLimit::Hold,
            hold_timeout_s: 3600,
            on_timeout: OnTimeout::Stop,
            suggest_model: None,
        }
    }

    #[test]
    fn budgets_are_checked() {
        assert_eq!(budget_problem(&budget("*", 1)), None, "the smallest limit is fine");
        assert!(budget_problem(&budget("*", 0)).unwrap().contains("more than $0"));
        assert!(budget_problem(&budget("", 5)).is_some());
        assert!(budget_problem(&budget(&"a".repeat(201), 5)).is_some());
        assert!(budget_problem(&budget("a#b", 5)).is_some(), "no call is ever counted under this name");
        assert!(budget_problem(&Budget { warn_pct: 0, ..budget("a", 5) }).is_some());
        assert!(budget_problem(&Budget { hold_timeout_s: 9, ..budget("a", 5) }).is_some());
    }

    #[test]
    fn a_switch_needs_a_price_at_the_apps_own_provider() {
        let p = Prices::from_json(
            r#"{"_note": "x", "hive": {"big": {"input": 1.0, "output": 2.0}, "small": {"input": 0.5, "output": 1.0}}, "openai": {"big": {"input": 1.0, "output": 2.0}, "gpt": {"input": 1.0, "output": 2.0}}}"#,
        )
        .unwrap();
        let group = |app: &str, model: &str, provider: &str| -> Group {
            serde_json::from_value(json!({"app": app, "model": model, "provider": provider, "calls": 9, "unmeasured": 0, "unpriced": 0, "hours": 1.0, "cost_usd": 1.0,
                "monthly_cost_usd": null, "input_tokens": 1, "cached_tokens": 0, "output_tokens": 1, "output_usd": 0.5, "reasoning_usd": 0.0,
                "cut_off": 0, "cut_off_usd": 0.0, "alternatives": [], "best": null}))
            .unwrap()
        };
        let groups = [group("bot", "big", "hive"), group("bot", "gpt", "openai"), group("web", "gpt", "openai")];
        let ok = |app: &str, from: &str, to: &str| no_price(&p, &groups, (app, from, to)).is_none();
        assert!(ok("bot", "big", "small"));
        assert!(!ok("bot", "big", "gpt"), "only another provider has a price for it");
        assert!(ok("bot", "gpt", "big") && !ok("bot", "gpt", "small"), "the calls being moved decide");
        assert!(ok("web", "big", "gpt") && !ok("web", "big", "small"), "or else the app's other calls");
        assert!(no_price(&p, &groups, ("bot", "big", "acme/unknown")).unwrap().contains("no price for acme/unknown at hive"));
        // Nothing is known about any call yet, or the cost service is older.
        for g in [vec![], vec![group("bot", "big", "")]] {
            assert!(no_price(&p, &g, ("bot", "big", "gpt")).is_none());
            assert!(no_price(&p, &g, ("bot", "big", "acme/unknown")).is_some());
        }
    }

    #[test]
    fn calls_without_a_price_are_named() {
        let app = |models: serde_json::Value| serde_json::from_value::<AppSpend>(json!({"app": "bot", "day_nusd": 0, "month_nusd": 0, "models_today": models})).unwrap();
        assert_eq!(unpriced_calls(&app(json!([{"model": "big"}, {"model": "small", "unpriced": 0}]))), None);
        let got = unpriced_calls(&app(json!([{"model": "big", "unpriced": 0}, {"model": "new", "unpriced": 3}, {"model": "newer", "unpriced": 2}])));
        assert_eq!(got, Some(Change::Unpriced { calls: 5, models: vec!["new".into(), "newer".into()] }));
    }

    #[test]
    fn a_raise_that_is_too_small_asks_again() {
        let usd = USD as u64;
        let b = Budget {
            app: "bot".into(),
            period: Period::Day,
            limit_nusd: usd,
            warn_pct: 80,
            at_limit: AtLimit::Hold,
            hold_timeout_s: 60,
            on_timeout: OnTimeout::Stop,
            suggest_model: None,
        };
        let held = AppState {
            app: "bot".into(),
            mode: AppMode::Holding,
            decision_id: Some("d1".into()),
            decision_registered: true,
            hold_until_ms: Some(9),
            ..Default::default()
        };
        let budgets = BTreeMap::from([("bot".to_string(), b)]);
        let (s, b) = changed_by(&ManageAction::RaiseLimit { add_usd: 0.5 }, "bot", held, &budgets).unwrap();
        let b = b.unwrap();
        assert_eq!(b.limit_nusd, usd * 3 / 2);
        // Spend is $2, still over the raised $1.50 limit.
        let (s, changes) = step(&s, &b, 2 * usd, 0, 1, || "d2".into(), |_, _| CallDecision { allowed: false, reasons: vec![] });
        assert_eq!(s.mode, AppMode::Holding);
        assert_eq!(s.decision_id.as_deref(), Some("d2"));
        assert!(matches!(changes[..], [Change::Held { .. }]));
    }

    fn bot_budget(suggest_model: Option<&str>) -> Budget {
        Budget {
            app: "bot".into(),
            period: Period::Day,
            limit_nusd: 1,
            warn_pct: 80,
            at_limit: AtLimit::Hold,
            hold_timeout_s: 60,
            on_timeout: OnTimeout::Stop,
            suggest_model: suggest_model.map(str::to_string),
        }
    }

    #[test]
    fn the_warning_offers_what_the_cost_service_found() {
        let alt = |model: &str, longer: Option<f64>, saving: Option<f64>| json!({"model": model, "same_length_usd": 0.5, "breaks_even_at_length": longer,
            "measured": saving.map(|s| json!({"verdict": if s > 0.0 { "cheaper" } else { "dearer" }, "calls": 30, "saving_pct": s, "low_pct": s - 5.0, "high_pct": s + 5.0,
                "saving_usd": s / 100.0, "monthly_saving_usd": null}))});
        let group = |model: &str, best: serde_json::Value| -> Group {
            serde_json::from_value(json!({"app": "bot", "model": model, "calls": 9, "unmeasured": 0, "unpriced": 0, "hours": 1.0, "cost_usd": 1.0,
                "monthly_cost_usd": null, "input_tokens": 1, "cached_tokens": 0, "output_tokens": 1, "output_usd": 0.5, "reasoning_usd": 0.0,
                "cut_off": 0, "cut_off_usd": 0.0, "alternatives": [alt("small", Some(2.0), Some(60.0)), alt("huge", None, None), alt("wordy", Some(2.0), Some(-87.0))], "best": best}))
            .unwrap()
        };
        let groups = [group("cached", json!(null)), group("big", alt("small", Some(2.0), Some(60.0))), group("new", alt("small", Some(2.0), None))];
        let today = ["cached", "big", "new"].map(str::to_string);
        let none = BTreeMap::new();

        // Nothing cheaper for the first model: offer the next one, never a guess.
        let s = suggest(&groups, "bot", &today, &bot_budget(None), &none).unwrap();
        assert_eq!((s.from.as_str(), s.to.as_str()), ("big", "small"));
        assert!(s.text().contains("measured 60% less (likely 55% to 65%): $0.600000 of the $1.000000"), "{}", s.text());
        // Not tried yet: no figure at all.
        let s = suggest(&groups, "bot", &today[2..], &bot_budget(None), &none).unwrap();
        assert!(s.text().contains("Try it on a few calls first") && !s.text().contains('$') && !s.text().contains('%'), "{}", s.text());
        assert!(suggest(&groups, "bot", &today[..1], &bot_budget(None), &none).is_none());
        assert!(suggest(&groups, "bot", &today[..2], &bot_budget(None), &BTreeMap::from([("big".to_string(), "small".to_string())])).is_none());

        // The owner's own choice is offered, but a dearer one is called dearer.
        let s = suggest(&groups, "bot", &today, &bot_budget(Some("huge")), &none).unwrap();
        assert!(s.chosen && s.text().contains("probably not cheaper"), "{}", s.text());
        let s = suggest(&groups, "bot", &today, &bot_budget(Some("wordy")), &none).unwrap();
        assert!(s.text().contains("did not find it cheaper"), "{}", s.text());
        let s = suggest(&groups, "bot", &today, &bot_budget(Some("unpriced")), &none).unwrap();
        assert!(s.known.is_none() && s.text().contains("do not know its price"));
    }
}
