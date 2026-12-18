// Budget rules, written in Cedar and checked by the limit service.
//
// Principals: App::"<name>" (calling a model) or User::"<name>" (changing
// settings). Spend is given in basis points of the budget (10000 = 100%),
// because Cedar has no decimals.

// Any app may call AI models by default.
@id("allow-calls")
permit (principal, action == Action::"call_model", resource);

// At or above 100% of its budget, an app may not call models until the
// owner raises the limit (Continue).
@id("budget-reached")
forbid (principal, action == Action::"call_model", resource)
when { context.spend_bp >= 10000 };

// The owner stopped this app.
@id("stopped-by-owner")
forbid (principal, action == Action::"call_model", resource)
when { context.stopped_by_owner };

// Only admins may change anything: budgets, models, loop settings, cost tests
// (they spend money), rollbacks, GPU servers, prices and the team. Everyone else who can sign in may only look.
@id("admins-manage-budgets")
permit (
  principal in Role::"admin",
  action in [Action::"edit_budget", Action::"raise_limit", Action::"stop", Action::"resume", Action::"switch_model",
    Action::"edit_loops", Action::"stop_loop", Action::"run_test", Action::"roll_back", Action::"launch_gpu",
    Action::"edit_prices", Action::"manage_team"],
  resource
);
