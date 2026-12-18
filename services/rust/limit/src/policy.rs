//! Cedar policy checks: may an app call a model, and may a user change budgets?

use std::str::FromStr;

use cedar_policy::{Authorizer, Context, Decision, Entities, EntityUid, PolicySet, Request};
use serde_json::json;

pub struct Policies {
    set: PolicySet,
    authorizer: Authorizer,
}

/// The answer to "may this app call a model now?", with the rules that decided it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallDecision {
    pub allowed: bool,
    /// Ids of the policies that decided (e.g. "budget-reached").
    pub reasons: Vec<String>,
}

/// Settings changes a user can ask for.
#[derive(Debug, Clone, Copy)]
pub enum Manage {
    EditBudget,
    RaiseLimit,
    Stop,
    Resume,
    SwitchModel,
    EditLoops,
    StopLoop,
    RunTest,
    RollBack,
    EditPrices,
    ManageTeam,
    LaunchGpu,
}

impl Manage {
    fn action(self) -> &'static str {
        match self {
            Manage::EditBudget => "edit_budget",
            Manage::RaiseLimit => "raise_limit",
            Manage::Stop => "stop",
            Manage::Resume => "resume",
            Manage::SwitchModel => "switch_model",
            Manage::EditLoops => "edit_loops",
            Manage::StopLoop => "stop_loop",
            Manage::RunTest => "run_test",
            Manage::RollBack => "roll_back",
            Manage::EditPrices => "edit_prices",
            Manage::ManageTeam => "manage_team",
            Manage::LaunchGpu => "launch_gpu",
        }
    }
}

fn uid(kind: &str, id: &str) -> anyhow::Result<EntityUid> {
    // serde_json quoting gives a correctly escaped Cedar string literal.
    Ok(EntityUid::from_str(&format!("{kind}::{}", serde_json::to_string(id)?))?)
}

impl Policies {
    pub fn parse(text: &str) -> anyhow::Result<Self> {
        let set = PolicySet::from_str(text).map_err(|e| anyhow::anyhow!("bad Cedar policies: {e}"))?;
        Ok(Self { set, authorizer: Authorizer::new() })
    }

    /// May `app` call a model, given its spend (basis points of budget, 10000 = 100%)?
    pub fn may_call(&self, app: &str, spend_bp: u64, stopped_by_owner: bool) -> anyhow::Result<CallDecision> {
        let context = Context::from_json_value(
            json!({ "spend_bp": spend_bp.min(i64::MAX as u64) as i64, "stopped_by_owner": stopped_by_owner }),
            None,
        )?;
        let request = Request::new(
            uid("App", app)?,
            uid("Action", "call_model")?,
            uid("Model", "any")?,
            context,
            None,
        )?;
        let resp = self.authorizer.is_authorized(&request, &self.set, &Entities::empty());
        // Report each deciding policy by its @id label, not Cedar's internal id.
        let mut reasons: Vec<String> = resp
            .diagnostics()
            .reason()
            .map(|id| {
                self.set
                    .policy(id)
                    .and_then(|p| p.annotation("id"))
                    .map_or_else(|| id.to_string(), str::to_string)
            })
            .collect();
        reasons.sort();
        Ok(CallDecision { allowed: resp.decision() == Decision::Allow, reasons })
    }

    /// May `user` (with the given roles) change settings for `app`?
    pub fn may_manage(&self, user: &str, roles: &[&str], what: Manage, app: &str) -> anyhow::Result<bool> {
        let parents: Vec<_> = roles.iter().map(|r| json!({"type": "Role", "id": r})).collect();
        let entities = Entities::from_json_value(
            json!([{ "uid": {"type": "User", "id": user}, "attrs": {}, "parents": parents }]),
            None,
        )?;
        let request = Request::new(
            uid("User", user)?,
            uid("Action", what.action())?,
            uid("App", app)?,
            Context::empty(),
            None,
        )?;
        Ok(self.authorizer.is_authorized(&request, &self.set, &entities).decision() == Decision::Allow)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policies() -> Policies {
        Policies::parse(include_str!("../../../../config/policies/limits.cedar")).unwrap()
    }

    #[test]
    fn under_budget_is_allowed() {
        let d = policies().may_call("support-bot", 9_999, false).unwrap();
        assert!(d.allowed);
        assert_eq!(d.reasons, vec!["allow-calls"]);
    }

    #[test]
    fn at_budget_is_blocked_by_the_budget_rule() {
        let d = policies().may_call("support-bot", 10_000, false).unwrap();
        assert!(!d.allowed);
        assert_eq!(d.reasons, vec!["budget-reached"]);
    }

    #[test]
    fn stopped_app_is_blocked_even_under_budget() {
        let d = policies().may_call("support-bot", 10, true).unwrap();
        assert!(!d.allowed);
        assert_eq!(d.reasons, vec!["stopped-by-owner"]);
    }

    #[test]
    fn app_names_with_quotes_are_safe() {
        assert!(policies().may_call("weird \"app\" name", 0, false).unwrap().allowed);
    }

    #[test]
    fn only_admins_manage_budgets() {
        let p = policies();
        assert!(p.may_manage("asha", &["admin"], Manage::RaiseLimit, "support-bot").unwrap());
        assert!(p.may_manage("asha", &["admin"], Manage::SwitchModel, "support-bot").unwrap());
        assert!(p.may_manage("asha", &["admin"], Manage::EditBudget, "support-bot").unwrap());
        assert!(!p.may_manage("ravi", &["viewer"], Manage::EditBudget, "support-bot").unwrap());
        assert!(!p.may_manage("ravi", &["viewer"], Manage::RaiseLimit, "support-bot").unwrap());
        assert!(!p.may_manage("ravi", &[], Manage::Stop, "support-bot").unwrap());
        for what in [Manage::EditLoops, Manage::StopLoop, Manage::RunTest, Manage::RollBack, Manage::EditPrices, Manage::ManageTeam, Manage::LaunchGpu] {
            assert!(p.may_manage("asha", &["admin"], what, "support-bot").unwrap());
            assert!(!p.may_manage("ravi", &["viewer"], what, "support-bot").unwrap());
        }
    }
}
