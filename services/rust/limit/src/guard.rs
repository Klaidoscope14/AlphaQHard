//! Loop guard, cost tests and the change history.
//!
//! The proxy finds loops and copies calls; the cost service adds up what they
//! cost; this decides what the proxy should do and tells the owner.

use std::collections::{BTreeMap, HashMap};

use aq_store::{CHANGES, COST_TESTS, LOOPS};
use aq_types::savings::Group;
use aq_types::pricing::ModelPrice;
use aq_types::{LOOP_REPEATS, LoopRule, TestRule, label_ok};
use aws_sdk_dynamodb::types::AttributeValue;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tracing::{info, warn};

use crate::engine::{Engine, ManageAction, ManageRequest, now_ms};
use crate::policy::Manage;
use crate::state::Budget;

type Item = HashMap<String, AttributeValue>;

const MINUTE: u64 = 60_000;
const HOUR: u64 = 60 * MINUTE;
/// Tell the owner again about the same loop only after it was quiet this long.
const QUIET: u64 = 6 * HOUR;
/// A Stop lasts this long after the loop's last call.
const STOP_LASTS: u64 = 24 * HOUR;
/// Copied calls take at most 2 minutes; after that, missing ones are lost.
const COPY_LIMIT: u64 = 3 * MINUTE;
/// A test that gets no calls ends after a day.
const TEST_LASTS: u64 = 24 * HOUR;
const HISTORY_KEEP_DAYS: u64 = 365;

fn s(v: impl Into<String>) -> AttributeValue {
    AttributeValue::S(v.into())
}
fn n(v: u64) -> AttributeValue {
    AttributeValue::N(v.to_string())
}
fn num(i: &Item, k: &str) -> u64 {
    i.get(k).and_then(|v| v.as_n().ok()).and_then(|v| v.parse().ok()).unwrap_or(0)
}
fn text(i: &Item, k: &str) -> String {
    i.get(k).and_then(|v| v.as_s().ok()).cloned().unwrap_or_default()
}
fn data<T: for<'de> Deserialize<'de>>(i: &Item) -> Option<T> {
    serde_json::from_str(i.get("data")?.as_s().ok()?).ok()
}
fn db_err<E: std::error::Error + 'static>(e: E) -> anyhow::Error {
    anyhow::anyhow!(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())
}
fn usd(nusd: u64) -> f64 {
    nusd as f64 / 1e9
}

// ---------- loops ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoopAction {
    /// Tell the owner and let them stop it. Unanswered, it carries on.
    Ask,
    /// Stop it straight away.
    Stop,
    /// Say nothing.
    Off,
}

/// The owner's choice for one app; `app = "*"` is for all other apps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoopSetting {
    pub app: String,
    pub repeats: u32,
    pub action: LoopAction,
}

impl LoopSetting {
    fn default_for(app: &str) -> Self {
        Self { app: app.into(), repeats: LOOP_REPEATS, action: LoopAction::Ask }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LoopView {
    pub id: String,
    pub app: String,
    pub version: String,
    pub tool: String,
    pub repeats: u64,
    /// Calls that went through while repeating, and what they cost.
    pub calls: u64,
    pub cost_usd: f64,
    /// Calls refused.
    pub cuts: u64,
    pub first_ms: u64,
    pub last_ms: u64,
    pub stopped_by: Option<String>,
    #[serde(skip)]
    alerted_ms: u64,
}

fn loop_view(i: &Item) -> LoopView {
    LoopView {
        id: text(i, "sk").trim_start_matches("LOOP#").to_string(),
        app: text(i, "app"),
        version: text(i, "version"),
        tool: text(i, "tool"),
        repeats: num(i, "repeats"),
        calls: num(i, "calls"),
        cost_usd: usd(num(i, "cost_nusd")),
        cuts: num(i, "cuts"),
        first_ms: num(i, "first_ms"),
        last_ms: num(i, "last_ms"),
        stopped_by: Some(text(i, "stopped_by")).filter(|v| !v.is_empty()),
        alerted_ms: num(i, "alerted_ms"),
    }
}

// ---------- cost tests ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CostTest {
    pub id: String,
    pub app: String,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub max_tokens: Option<u64>,
    /// One call in this many is copied (0 or 1: every call until done).
    #[serde(default)]
    pub one_in: u64,
    pub calls: u64,
    pub cap_nusd: u64,
    pub created_ms: u64,
    pub created_by: String,
}

#[derive(Debug, Deserialize)]
pub struct NewTest {
    pub app: String,
    pub from: String,
    pub to: String,
    pub max_tokens: Option<u64>,
    pub calls: u64,
    pub cap_usd: f64,
    /// Spread the copies over about an hour instead of taking the next calls.
    #[serde(default)]
    pub spread: bool,
}

/// Copy one call in how many, to be done in about an hour at the app's usual pace.
fn one_in(groups: &[Group], app: &str, model: &str, wanted: u64) -> u64 {
    let an_hour = groups.iter().find(|g| g.app == app && g.model == model).map_or(0.0, |g| g.calls as f64 / g.hours.max(1.0));
    ((an_hour / wanted as f64) as u64).max(1)
}

#[derive(Debug, Deserialize)]
pub struct NewPrice {
    pub provider: String,
    pub model: String,
    pub price: Option<ModelPrice>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TestView {
    #[serde(flatten)]
    pub test: CostTest,
    /// "running" or "done".
    pub status: String,
    pub end_reason: String,
    pub ended_ms: u64,
    pub claimed: u64,
    pub finished: u64,
    pub spent_usd: f64,
    #[serde(skip)]
    spent_nusd: u64,
    /// Copies that cost something we could not work out.
    #[serde(skip)]
    unpriced: u64,
    #[serde(skip)]
    last_claim_ms: u64,
}

fn test_view(i: &Item) -> Option<TestView> {
    Some(TestView {
        test: data(i)?,
        status: text(i, "status"),
        end_reason: text(i, "end_reason"),
        ended_ms: num(i, "ended_ms"),
        claimed: num(i, "claimed"),
        finished: num(i, "finished"),
        spent_usd: usd(num(i, "spent_nusd")),
        spent_nusd: num(i, "spent_nusd"),
        unpriced: num(i, "unpriced"),
        last_claim_ms: num(i, "last_claim_ms"),
    })
}

impl TestView {
    fn running(&self) -> bool {
        self.status == "running"
    }

    /// Why this test is over, if it is.
    fn over(&self, now: u64) -> Option<&'static str> {
        // Calls on their way still count, so wait for them (but not forever).
        let settled = self.finished >= self.claimed || now > self.last_claim_ms + COPY_LIMIT;
        if self.unpriced > 0 && settled {
            Some("no price for this model, so the spending cap could not be kept")
        } else if self.claimed >= self.test.calls && settled {
            Some("all calls measured")
        } else if self.spent_nusd >= self.test.cap_nusd && settled {
            Some("spending cap reached")
        } else if now > self.test.created_ms + TEST_LASTS {
            Some("not enough calls within a day")
        } else {
            None
        }
    }
}

// ---------- history ----------

/// How to put things back the way they were.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "snake_case")]
pub enum Saved {
    /// `None`: there was no budget.
    Budget { budget: Option<Budget> },
    Switch { from: String, to: Option<String> },
    Loops { setting: Option<LoopSetting> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Change {
    pub ts_ms: u64,
    pub user: String,
    pub app: String,
    pub summary: String,
    #[serde(default)]
    pub before: Option<Saved>,
    #[serde(default)]
    pub after: Option<Saved>,
    /// For a model switch: what we said it would save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub predicted: Option<Prediction>,
}

/// What a cost test told the owner a switch would save, in percent of the cost per call.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Prediction {
    pub saving_pct: f64,
    pub low_pct: f64,
    pub high_pct: f64,
}

/// One model switch and how long it was on.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Switched {
    pub id: String,
    pub app: String,
    pub from: String,
    pub to: String,
    pub user: String,
    pub at_ms: u64,
    /// 0 while it is still on.
    pub until_ms: u64,
    pub predicted: Option<Prediction>,
}

/// Reads the switches out of the change history (oldest first). A later change
/// to the same switch, such as an undo, ends the one before it.
fn switches(history: Vec<(String, Change)>) -> Vec<Switched> {
    let mut out: Vec<Switched> = Vec::new();
    for (id, c) in history {
        let Some(Saved::Switch { from, to }) = c.after else { continue };
        if let Some(last) = out.iter_mut().rev().find(|s| s.app == c.app && s.from == from && s.until_ms == 0) {
            last.until_ms = c.ts_ms;
        }
        if let Some(to) = to {
            out.push(Switched { id, app: c.app, from, to, user: c.user, at_ms: c.ts_ms, until_ms: 0, predicted: c.predicted });
        }
    }
    out
}

#[derive(Serialize)]
pub struct ChangeView {
    pub id: String,
    #[serde(flatten)]
    pub change: Change,
    pub undone_by: Option<String>,
}

// ---------- kept in memory, refreshed with everything else ----------

#[derive(Default)]
pub struct Guard {
    settings: BTreeMap<String, LoopSetting>,
    loops: Vec<LoopView>,
    tests: Vec<TestView>,
}

impl Guard {
    fn setting(&self, app: &str) -> LoopSetting {
        self.settings.get(app).or_else(|| self.settings.get("*")).cloned().unwrap_or_else(|| LoopSetting::default_for("*"))
    }

    fn rule_for(&self, app: &str, now: u64) -> LoopRule {
        let set = self.setting(app);
        let stopped = self.loops.iter().filter(|l| {
            l.stopped_by.is_some() && (app == "*" || l.app == app) && now < l.last_ms + STOP_LASTS
        });
        LoopRule { at: set.repeats, cut_all: set.action == LoopAction::Stop, cut: stopped.map(|l| l.id.clone()).collect() }
    }

    /// Loop rule for apps without a rule of their own, and the apps that need one.
    pub fn loop_rules(&self, now: u64) -> (LoopRule, BTreeMap<String, LoopRule>) {
        let own = self.settings.keys().filter(|a| a.as_str() != "*").map(|a| (a.clone(), self.rule_for(a, now))).collect();
        (self.rule_for("*", now), own)
    }

    pub fn test_rules(&self) -> BTreeMap<String, TestRule> {
        self.tests
            .iter()
            .filter(|t| t.running() && t.claimed < t.test.calls && t.spent_nusd < t.test.cap_nusd)
            .map(|t| {
                let c = &t.test;
                (c.app.clone(), TestRule { id: c.id.clone(), from: c.from.clone(), model: c.to.clone(), max_tokens: c.max_tokens, one_in: c.one_in })
            })
            .collect()
    }

    /// Loops the owner should hear about now.
    fn to_announce(&self, now: u64) -> Vec<(LoopView, LoopSetting)> {
        self.loops
            .iter()
            .map(|l| (l.clone(), self.setting(&l.app)))
            .filter(|(l, set)| {
                set.action != LoopAction::Off
                    && l.stopped_by.is_none()
                    && l.repeats >= u64::from(set.repeats)
                    && now < l.last_ms + HOUR
                    && (l.alerted_ms == 0 || l.last_ms > l.alerted_ms + QUIET)
            })
            .collect()
    }
}

/// `Ok(Err(why))`: refused, with a reason for the person asking.
type Answer<T> = anyhow::Result<Result<T, String>>;

impl Engine {
    async fn rows(&self, table: &str, tenant: &str, newest: Option<i32>) -> anyhow::Result<Vec<Item>> {
        let mut out = Vec::new();
        let mut next = None;
        loop {
            let page = self
                .db
                .query()
                .table_name(table)
                .key_condition_expression("pk = :pk")
                .expression_attribute_values(":pk", s(tenant))
                .consistent_read(true)
                .scan_index_forward(newest.is_none())
                .set_limit(newest)
                .set_exclusive_start_key(next)
                .send()
                .await
                .map_err(db_err)?;
            out.extend(page.items().iter().cloned());
            next = page.last_evaluated_key().cloned();
            if next.is_none() || newest.is_some() {
                return Ok(out);
            }
        }
    }

    pub(crate) async fn load_guard(&self, tenant: &str) -> anyhow::Result<Guard> {
        let mut g = Guard::default();
        for i in self.rows(LOOPS, tenant, None).await? {
            if text(&i, "sk").starts_with("LOOP#") {
                g.loops.push(loop_view(&i));
            } else if let Some(set) = data::<LoopSetting>(&i) {
                g.settings.insert(set.app.clone(), set);
            }
        }
        g.loops.sort_by_key(|l| std::cmp::Reverse(l.last_ms));
        g.tests = self.rows(COST_TESTS, tenant, None).await?.iter().filter_map(test_view).collect();
        g.tests.sort_by_key(|t| std::cmp::Reverse(t.test.created_ms));
        Ok(g)
    }

    /// Alerts about new loops and ends finished tests. Run by the active copy only.
    pub(crate) async fn check_guard(&self, tenant: &str) -> anyhow::Result<()> {
        let now = now_ms();
        let (loops, ended) = {
            let map = self.tenants.lock().await;
            let Some(t) = map.get(tenant) else { return Ok(()) };
            let ended: Vec<(TestView, &str)> =
                t.guard.tests.iter().filter(|t| t.running()).filter_map(|t| Some((t.clone(), t.over(now)?))).collect();
            (t.guard.to_announce(now), ended)
        };
        for (l, set) in loops {
            // Noted first, and only if nobody else did: one alert per loop.
            let noted = self
                .db
                .update_item()
                .table_name(LOOPS)
                .key("pk", s(tenant))
                .key("sk", s(format!("LOOP#{}", l.id)))
                .update_expression("SET alerted_ms = :now")
                .condition_expression("attribute_not_exists(alerted_ms) OR alerted_ms = :was")
                .expression_attribute_values(":now", n(now))
                .expression_attribute_values(":was", n(l.alerted_ms))
                .send()
                .await;
            match noted {
                Ok(_) => {}
                Err(e) if e.as_service_error().is_some_and(|e| e.is_conditional_check_failed_exception()) => continue,
                Err(e) => return Err(db_err(e)),
            }
            let what = format!(
                "{} {} is stuck in a loop: it called {} {} times in a row with the same input and got the same result. The repeats cost ${:.6} so far.",
                l.app, l.version, l.tool, l.repeats, l.cost_usd
            );
            let (level, msg) = match set.action {
                LoopAction::Stop => ("warning", format!("{what} We stopped it, as you chose.")),
                _ => ("critical", format!("{what} Stop it? It carries on until you do.")),
            };
            info!(tenant, app = %l.app, id = %l.id, repeats = l.repeats, "loop found");
            let ask = set.action == LoopAction::Ask;
            self.alert(tenant, &l.app, level, "loop", msg, json!({"loop_id": ask.then_some(&l.id)})).await;
        }
        for (t, why) in ended {
            if self.end_test(tenant, &t.test.id, why).await? {
                let msg = format!(
                    "Cost test finished for {}: {} of {} calls tried on {} ({why}). See the result on the Optimise page.",
                    t.test.app, t.finished, t.test.calls, t.test.to
                );
                self.alert(tenant, &t.test.app, "info", "cost_test", msg, json!({})).await;
            }
        }
        Ok(())
    }

    async fn reload_guard(&self, tenant: &str) {
        match self.load_guard(tenant).await {
            Ok(g) => self.tenants.lock().await.entry(tenant.to_string()).or_default().guard = g,
            Err(e) => warn!(error = %e, "could not refresh; showing the last known state"),
        }
    }

    fn refused(&self, user: &str, roles: &[String], what: Manage, app: &str) -> Option<String> {
        (!self.may(user, roles, what, app)).then(|| "only admins may do this".to_string())
    }

    // --- loops ---

    pub async fn loops(&self, tenant: &str) -> (Vec<LoopView>, Vec<LoopSetting>) {
        self.reload_guard(tenant).await;
        let map = self.tenants.lock().await;
        let Some(g) = map.get(tenant).map(|t| &t.guard) else { return (vec![], vec![]) };
        let mut settings: Vec<_> = g.settings.values().cloned().collect();
        if !g.settings.contains_key("*") {
            settings.insert(0, LoopSetting::default_for("*"));
        }
        (g.loops.iter().take(50).cloned().collect(), settings)
    }

    /// `setting = None` removes the app's own choice, so the default applies.
    pub async fn set_loop_setting(
        &self,
        tenant: &str,
        (user, roles): (&str, &[String]),
        app: &str,
        setting: Option<LoopSetting>,
    ) -> Answer<()> {
        if let Some(no) = self.refused(user, roles, Manage::EditLoops, app) {
            return Ok(Err(no));
        }
        if app.is_empty() || app.len() > 200 || setting.as_ref().is_some_and(|x| !(3..=50).contains(&x.repeats)) {
            return Ok(Err("repeats must be between 3 and 50".into()));
        }
        let key = format!("SET#{app}");
        let before = self.tenants.lock().await.get(tenant).and_then(|t| t.guard.settings.get(app).cloned());
        match &setting {
            Some(x) => {
                let put = self.db.put_item().table_name(LOOPS).item("pk", s(tenant)).item("sk", s(key));
                put.item("data", s(serde_json::to_string(x)?)).send().await.map_err(db_err)?;
            }
            None => {
                let del = self.db.delete_item().table_name(LOOPS).key("pk", s(tenant)).key("sk", s(key));
                del.send().await.map_err(db_err)?;
            }
        }
        let who = if app == "*" { "all other apps" } else { app };
        let summary = match &setting {
            Some(x) => format!(
                "Loops in {who}: {} after {} repeats",
                match x.action {
                    LoopAction::Ask => "ask me",
                    LoopAction::Stop => "stop automatically",
                    LoopAction::Off => "ignore",
                },
                x.repeats
            ),
            None => format!("Loops in {who}: back to the default"),
        };
        self.note(tenant, user, app, summary, Some(Saved::Loops { setting: before }), Some(Saved::Loops { setting })).await;
        self.reload_guard(tenant).await;
        Ok(Ok(()))
    }

    pub async fn stop_loop(&self, tenant: &str, (user, roles): (&str, &[String]), id: &str) -> Answer<()> {
        self.reload_guard(tenant).await;
        let found = {
            let map = self.tenants.lock().await;
            map.get(tenant).and_then(|t| t.guard.loops.iter().find(|l| l.id == id).cloned())
        };
        let Some(l) = found else { return Ok(Err("this loop is no longer known".into())) };
        if let Some(no) = self.refused(user, roles, Manage::StopLoop, &l.app) {
            return Ok(Err(no));
        }
        self.db
            .update_item()
            .table_name(LOOPS)
            .key("pk", s(tenant))
            .key("sk", s(format!("LOOP#{id}")))
            .update_expression("SET stopped_by = :by")
            .expression_attribute_values(":by", s(user))
            .send()
            .await
            .map_err(db_err)?;
        self.note(tenant, user, &l.app, format!("Stopped a loop in {} ({}, {} repeats)", l.app, l.tool, l.repeats), None, None).await;
        // Also tells everyone's dashboard that the question is answered.
        let msg = format!("{}: {user} stopped the looping agent. Its next call is refused.", l.app);
        self.alert(tenant, &l.app, "info", "loop_stopped", msg, json!({"loop_id": id})).await;
        self.reload_guard(tenant).await;
        Ok(Ok(()))
    }

    // --- cost tests ---

    pub async fn tests(&self, tenant: &str) -> Vec<TestView> {
        self.reload_guard(tenant).await;
        let map = self.tenants.lock().await;
        map.get(tenant).map(|t| t.guard.tests.iter().take(20).cloned().collect()).unwrap_or_default()
    }

    pub async fn start_test(&self, tenant: &str, (user, roles): (&str, &[String]), new: NewTest) -> Answer<CostTest> {
        if let Some(no) = self.refused(user, roles, Manage::RunTest, &new.app) {
            return Ok(Err(no));
        }
        let no = |why: &str| Ok(Err(why.to_string()));
        if ![&new.app, &new.from, &new.to].into_iter().all(|v| label_ok(v)) {
            return no("app and both models are required");
        }
        if !(5..=100).contains(&new.calls) || !(new.cap_usd > 0.0 && new.cap_usd <= 5.0) {
            return no("a test is 5 to 100 calls and may spend up to $5");
        }
        if new.max_tokens == Some(0) {
            return no("the answer limit must be at least 1 token");
        }
        // Without a price we could not keep to the spending cap.
        if let Some(why) = self.price_problem(tenant, &new.app, &new.from, &new.to).await {
            return Ok(Err(why));
        }
        if self.tests(tenant).await.iter().any(|t| t.running() && t.test.app == new.app) {
            return Ok(Err(format!("a test is already running for {}", new.app)));
        }
        let one_in = if new.spread { one_in(&self.savings(tenant, false).await, &new.app, &new.from, new.calls) } else { 1 };
        let test = CostTest {
            one_in,
            id: uuid::Uuid::new_v4().to_string(),
            app: new.app,
            from: new.from,
            to: new.to,
            max_tokens: new.max_tokens,
            calls: new.calls,
            cap_nusd: (new.cap_usd * 1e9) as u64,
            created_ms: now_ms(),
            created_by: user.into(),
        };
        self.db
            .put_item()
            .table_name(COST_TESTS)
            .item("pk", s(tenant))
            .item("sk", s(format!("TEST#{}", test.id)))
            .item("data", s(serde_json::to_string(&test)?))
            .item("status", s("running"))
            .item("claimed", n(0))
            .item("finished", n(0))
            .item("spent_nusd", n(0))
            .send()
            .await
            .map_err(db_err)?;
        let limit = test.max_tokens.map(|m| format!(", answers up to {m} tokens")).unwrap_or_default();
        self.note(tenant, user, &test.app, format!("Started a cost test for {}: {} calls on {}{limit}", test.app, test.calls, test.to), None, None)
            .await;
        self.reload_guard(tenant).await;
        Ok(Ok(test))
    }

    pub async fn stop_test(&self, tenant: &str, (user, roles): (&str, &[String]), id: &str) -> Answer<()> {
        let Some(t) = self.tests(tenant).await.into_iter().find(|t| t.test.id == id) else {
            return Ok(Err("this test is no longer known".into()));
        };
        if let Some(no) = self.refused(user, roles, Manage::RunTest, &t.test.app) {
            return Ok(Err(no));
        }
        self.end_test(tenant, id, "stopped early").await?;
        self.reload_guard(tenant).await;
        Ok(Ok(()))
    }

    /// Returns whether this call ended it (and not another copy).
    async fn end_test(&self, tenant: &str, id: &str, why: &str) -> anyhow::Result<bool> {
        let ended = self
            .db
            .update_item()
            .table_name(COST_TESTS)
            .key("pk", s(tenant))
            .key("sk", s(format!("TEST#{id}")))
            .update_expression("SET #s = :done, end_reason = :why, ended_ms = :now")
            .condition_expression("#s = :running")
            .expression_attribute_names("#s", "status")
            .expression_attribute_values(":done", s("done"))
            .expression_attribute_values(":running", s("running"))
            .expression_attribute_values(":why", s(why))
            .expression_attribute_values(":now", n(now_ms()))
            .send()
            .await;
        match ended {
            Ok(_) => Ok(true),
            Err(e) if e.as_service_error().is_some_and(|e| e.is_conditional_check_failed_exception()) => Ok(false),
            Err(e) => Err(db_err(e)),
        }
    }

    /// Gives a proxy one of the test's calls, or not. One counter in the
    /// database, so the number of calls is exact however many proxies ask.
    pub async fn claim_call(&self, tenant: &str, id: &str) -> anyhow::Result<bool> {
        let limits = {
            let map = self.tenants.lock().await;
            map.get(tenant).and_then(|t| t.guard.tests.iter().find(|t| t.test.id == id)).map(|t| (t.test.calls, t.test.cap_nusd))
        };
        let Some((calls, cap)) = limits else { return Ok(false) };
        let claimed = self
            .db
            .update_item()
            .table_name(COST_TESTS)
            .key("pk", s(tenant))
            .key("sk", s(format!("TEST#{id}")))
            .update_expression("SET last_claim_ms = :now ADD claimed :one")
            .condition_expression("#s = :running AND claimed < :calls AND spent_nusd < :cap AND (attribute_not_exists(unpriced) OR unpriced = :none)")
            .expression_attribute_names("#s", "status")
            .expression_attribute_values(":running", s("running"))
            .expression_attribute_values(":now", n(now_ms()))
            .expression_attribute_values(":one", n(1))
            .expression_attribute_values(":none", n(0))
            .expression_attribute_values(":calls", n(calls))
            .expression_attribute_values(":cap", n(cap))
            .send()
            .await;
        match claimed {
            Ok(_) => Ok(true),
            Err(e) if e.as_service_error().is_some_and(|e| e.is_conditional_check_failed_exception()) => Ok(false),
            Err(e) => Err(db_err(e)),
        }
    }

    // --- model prices ---

    /// Every price this customer's costs use, and which ones are their own.
    pub async fn list_prices(&self, tenant: &str) -> anyhow::Result<serde_json::Value> {
        let own = self.prices.own(tenant).await.map_err(anyhow::Error::msg)?;
        let own: Vec<_> = own.iter().map(|(provider, model, p)| json!({"provider": provider, "model": model, "price": p})).collect();
        Ok(json!({"prices": self.prices.of(tenant).await.all(), "own": own}))
    }

    /// `price = None`: back to the shared price, if there is one.
    pub async fn set_price(&self, tenant: &str, (user, roles): (&str, &[String]), new: NewPrice) -> Answer<()> {
        if let Some(no) = self.refused(user, roles, Manage::EditPrices, "*") {
            return Ok(Err(no));
        }
        let name_ok = |s: &str, max: usize| !s.is_empty() && s.len() <= max && !s.contains('#') && !s.contains(char::is_control);
        if !name_ok(&new.provider, 40) || !name_ok(&new.model, 200) {
            return Ok(Err("provider and model are required".into()));
        }
        // USD per million tokens; the top keeps a typing mistake from looking like a fortune.
        let fine = |v: f64| v.is_finite() && (0.0..=1000.0).contains(&v);
        if new.price.is_some_and(|p| !fine(p.input) || !fine(p.output) || p.cached_input.is_some_and(|c| !fine(c))) {
            return Ok(Err("prices are in USD per million tokens, from 0 to 1000".into()));
        }
        self.prices.set(tenant, &new.provider, &new.model, new.price).await.map_err(anyhow::Error::msg)?;
        let summary = match new.price {
            Some(p) => format!("Price of {}: ${} in, ${} out per million tokens", new.model, p.input, p.output),
            None => format!("Price of {}: own price removed", new.model),
        };
        self.note(tenant, user, "*", summary, None, None).await;
        Ok(Ok(()))
    }

    // --- history ---

    /// Writes a change down. A failure is logged; the change itself stands.
    pub(crate) async fn note(
        &self,
        tenant: &str,
        user: &str,
        app: &str,
        summary: String,
        before: Option<Saved>,
        after: Option<Saved>,
    ) {
        self.note_with(tenant, user, app, summary, before, after, None).await;
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn note_with(
        &self,
        tenant: &str,
        user: &str,
        app: &str,
        summary: String,
        before: Option<Saved>,
        after: Option<Saved>,
        predicted: Option<Prediction>,
    ) {
        let now = now_ms();
        let change = Change { ts_ms: now, user: user.into(), app: app.into(), summary, before, after, predicted };
        let put = self
            .db
            .put_item()
            .table_name(CHANGES)
            .item("pk", s(tenant))
            .item("sk", s(format!("{now:013}#{}", uuid::Uuid::new_v4())))
            .item("data", s(serde_json::to_string(&change).unwrap_or_default()))
            .item("ttl", n(now / 1000 + HISTORY_KEEP_DAYS * 86_400));
        if let Err(e) = put.send().await {
            warn!(error = %db_err(e), summary = %change.summary, "could not write history");
        }
    }

    /// What a switch should save, if a cost test measured it. Without one we
    /// predict nothing: prices alone have the wrong sign too often.
    pub(crate) async fn predict(&self, tenant: &str, app: &str, from: &str, to: &str) -> Option<Prediction> {
        let groups = self.savings(tenant, true).await;
        let a = groups.iter().find(|g| g.app == app && g.model == from)?.alternatives.iter().find(|a| a.model == to)?;
        a.measured.as_ref().map(|m| Prediction { saving_pct: m.saving_pct, low_pct: m.low_pct, high_pct: m.high_pct })
    }

    /// Every model switch, oldest first, with what we predicted for it.
    pub async fn switches(&self, tenant: &str) -> anyhow::Result<Vec<Switched>> {
        let rows = self.rows(CHANGES, tenant, None).await?;
        Ok(switches(rows.iter().filter_map(|i| Some((text(i, "sk"), data(i)?))).collect()))
    }

    pub async fn history(&self, tenant: &str) -> anyhow::Result<Vec<ChangeView>> {
        let rows = self.rows(CHANGES, tenant, Some(50)).await?;
        Ok(rows
            .iter()
            .filter_map(|i| {
                let undone_by = Some(text(i, "undone_by")).filter(|v| !v.is_empty());
                Some(ChangeView { id: text(i, "sk"), change: data(i)?, undone_by })
            })
            .collect())
    }

    /// What a saved thing looks like right now.
    async fn current(&self, tenant: &str, app: &str, like: &Saved) -> anyhow::Result<Saved> {
        self.refresh(tenant).await?;
        let map = self.tenants.lock().await;
        let t = map.get(tenant);
        Ok(match like {
            Saved::Budget { .. } => Saved::Budget { budget: t.and_then(|t| t.budgets.get(app).cloned()) },
            Saved::Switch { from, .. } => Saved::Switch {
                from: from.clone(),
                to: t.and_then(|t| t.states.get(app)?.model_switch.get(from).cloned()),
            },
            Saved::Loops { .. } => Saved::Loops { setting: t.and_then(|t| t.guard.settings.get(app).cloned()) },
        })
    }

    /// Puts one change back, unless the same thing was changed again since.
    pub async fn undo(&self, tenant: &str, (user, roles): (&str, &[String]), id: &str) -> Answer<()> {
        let key = |r: aws_sdk_dynamodb::operation::get_item::builders::GetItemFluentBuilder| r.key("pk", s(tenant)).key("sk", s(id));
        let got = key(self.db.get_item().table_name(CHANGES)).send().await.map_err(db_err)?;
        let Some(c) = got.item().and_then(data::<Change>) else { return Ok(Err("this change is no longer known".into())) };
        let (Some(before), Some(after)) = (c.before, c.after) else { return Ok(Err("this change cannot be undone".into())) };
        if self.current(tenant, &c.app, &after).await? != after {
            return Ok(Err("this was changed again since; undo the newer change first".into()));
        }
        let done = match before {
            Saved::Budget { budget } => {
                if let Some(no) = self.refused(user, roles, Manage::EditBudget, &c.app) {
                    return Ok(Err(no));
                }
                match budget {
                    Some(b) => self.put_budget(tenant, user, b).await?,
                    None => self.delete_budget(tenant, user, &c.app).await?,
                }
                let _ = self.tick(tenant, true).await;
                Ok(())
            }
            Saved::Switch { from, to } => {
                if let Some(no) = self.refused(user, roles, Manage::SwitchModel, &c.app) {
                    return Ok(Err(no));
                }
                let req = ManageRequest {
                    tenant: tenant.into(),
                    app: c.app.clone(),
                    user: user.into(),
                    roles: roles.to_vec(),
                    decision_id: None,
                    action: ManageAction::SwitchModel { from, to },
                };
                self.manage(req).await?.map(|_| ())
            }
            Saved::Loops { setting } => self.set_loop_setting(tenant, (user, roles), &c.app, setting).await?,
        };
        if done.is_ok() {
            let mark = self.db.update_item().table_name(CHANGES).key("pk", s(tenant)).key("sk", s(id));
            let mark = mark.update_expression("SET undone_by = :u").expression_attribute_values(":u", s(user));
            if let Err(e) = mark.send().await {
                warn!(error = %db_err(e), "undone, but could not mark it");
            }
        }
        Ok(done)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_loop(app: &str, repeats: u64) -> LoopView {
        LoopView {
            id: format!("id-{app}"),
            app: app.into(),
            version: "v1".into(),
            tool: "lookup".into(),
            repeats,
            calls: repeats,
            cost_usd: 0.1,
            cuts: 0,
            first_ms: 0,
            last_ms: 100 * HOUR,
            stopped_by: None,
            alerted_ms: 0,
        }
    }

    fn guard(loops: Vec<LoopView>, settings: &[(&str, LoopAction)]) -> Guard {
        let settings = settings.iter().map(|(a, action)| (a.to_string(), LoopSetting { app: a.to_string(), repeats: 5, action: *action }));
        Guard { loops, settings: settings.collect(), tests: vec![] }
    }

    const NOW: u64 = 100 * HOUR;

    #[test]
    fn by_default_the_owner_is_asked_and_nothing_is_stopped() {
        let g = guard(vec![a_loop("bot", 5)], &[]);
        assert_eq!(g.to_announce(NOW).len(), 1);
        assert_eq!(g.loop_rules(NOW).0, LoopRule::default());
        assert!(guard(vec![a_loop("bot", 4)], &[]).to_announce(NOW).is_empty(), "too few repeats");
    }

    #[test]
    fn a_stop_reaches_the_proxy_for_that_loop_only() {
        let mut l = a_loop("bot", 6);
        l.stopped_by = Some("asha".into());
        let g = guard(vec![l, a_loop("other", 9)], &[("other", LoopAction::Ask)]);
        let (all, own) = g.loop_rules(NOW);
        assert_eq!((all.cut.as_slice(), all.cut_all), (&["id-bot".to_string()][..], false));
        assert!(own["other"].cut.is_empty());
        assert!(g.loop_rules(NOW + STOP_LASTS + 1).0.cut.is_empty(), "a stop does not last forever");
    }

    #[test]
    fn automatic_and_off_are_per_app() {
        let g = guard(vec![a_loop("bot", 9), a_loop("calm", 9)], &[("bot", LoopAction::Stop), ("calm", LoopAction::Off)]);
        let (all, own) = g.loop_rules(NOW);
        assert!(own["bot"].cut_all && !own["calm"].cut_all && !all.cut_all);
        let told: Vec<_> = g.to_announce(NOW).into_iter().map(|(l, _)| l.app).collect();
        assert_eq!(told, ["bot"]);
    }

    #[test]
    fn the_same_loop_is_announced_once_until_it_was_quiet() {
        let mut l = a_loop("bot", 9);
        l.alerted_ms = NOW - HOUR;
        assert!(guard(vec![l.clone()], &[]).to_announce(NOW).is_empty());
        l.alerted_ms = NOW - QUIET - 1;
        assert_eq!(guard(vec![l], &[]).to_announce(NOW).len(), 1);
    }

    #[test]
    fn a_later_change_ends_a_switch() {
        let change = |ts_ms, app: &str, to: Option<&str>| {
            let after = Some(Saved::Switch { from: "big".into(), to: to.map(str::to_string) });
            let c = Change { ts_ms, user: "asha".into(), app: app.into(), summary: String::new(), before: None, after, predicted: None };
            (ts_ms.to_string(), c)
        };
        let got = switches(vec![change(1, "a", Some("small")), change(2, "b", Some("small")), change(3, "a", Some("tiny")), change(4, "a", None)]);
        let got: Vec<_> = got.iter().map(|s| (s.app.as_str(), s.to.as_str(), s.at_ms, s.until_ms)).collect();
        assert_eq!(got, [("a", "small", 1, 3), ("b", "small", 2, 0), ("a", "tiny", 3, 4)]);
    }

    #[test]
    fn a_spread_sample_takes_about_an_hour() {
        let group = |calls: u64, hours: f64| -> Group {
            serde_json::from_value(json!({"app": "a", "model": "m", "calls": calls, "unmeasured": 0, "unpriced": 0, "hours": hours, "cost_usd": 1.0,
                "monthly_cost_usd": null, "input_tokens": 1, "cached_tokens": 0, "output_tokens": 1, "output_usd": 0.5, "reasoning_usd": 0.0,
                "cut_off": 0, "cut_off_usd": 0.0, "alternatives": [], "best": null}))
            .unwrap()
        };
        assert_eq!(one_in(&[group(60_000, 100.0)], "a", "m", 30), 20, "600 an hour, 30 wanted");
        assert_eq!(one_in(&[group(40, 100.0)], "a", "m", 30), 1, "a quiet app: copy every call");
        assert_eq!(one_in(&[], "a", "m", 30), 1);
    }

    #[test]
    fn a_test_ends_at_its_calls_its_cap_or_after_a_day() {
        let test = CostTest {
            id: "t".into(), app: "bot".into(), from: "a".into(), to: "b".into(), max_tokens: None, one_in: 1,
            calls: 10, cap_nusd: 1000, created_ms: NOW, created_by: "asha".into(),
        };
        let view = |claimed, finished, spent_nusd| TestView {
            test: test.clone(), status: "running".into(), end_reason: String::new(), ended_ms: 0,
            claimed, finished, spent_usd: 0.0, spent_nusd, unpriced: 0, last_claim_ms: NOW,
        };
        assert_eq!(view(5, 5, 10).over(NOW), None);
        assert_eq!(view(10, 9, 10).over(NOW), None, "one answer is still on its way");
        assert_eq!(view(10, 9, 10).over(NOW + COPY_LIMIT + 1), Some("all calls measured"));
        assert_eq!(view(10, 10, 10).over(NOW), Some("all calls measured"));
        assert_eq!(view(5, 5, 1000).over(NOW), Some("spending cap reached"));
        assert_eq!(view(0, 0, 0).over(NOW + TEST_LASTS + 1), Some("not enough calls within a day"));
        let blind = TestView { unpriced: 1, ..view(5, 5, 0) };
        assert!(blind.over(NOW).unwrap().contains("no price"), "a cap nobody can check ends the test");
        let g = Guard { tests: vec![view(10, 5, 10)], ..Default::default() };
        assert!(g.test_rules().is_empty(), "no more copies once all calls are given out");
    }
}
