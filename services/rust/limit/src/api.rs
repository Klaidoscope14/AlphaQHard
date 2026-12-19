//! HTTP API of the limit service. Routes need the internal API key, except
//! /v1/rules, which a customer's proxy may read with its own key.

use std::sync::Arc;

use axum::extract::{Query, Request, State};
use aq_store::keys::{Caller, KeyRing};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use crate::engine::{Engine, ManageRequest};
use crate::guard::{LoopSetting, NewPrice, NewTest};
use crate::policy::Manage;
use crate::state::Budget;

#[derive(Deserialize)]
struct TenantQuery {
    tenant: Option<String>,
}

#[derive(Deserialize)]
struct AppQuery {
    tenant: Option<String>,
    app: String,
}

/// A proxy instance's held calls per app (see the proxy's `held` module).
#[derive(Deserialize)]
struct HeldReport {
    tenant: Option<String>,
    instance: String,
    apps: std::collections::BTreeMap<String, u32>,
}

#[derive(Deserialize)]
struct PutBudget {
    tenant: Option<String>,
    budget: Budget,
}

fn tenant(t: Option<String>) -> String {
    t.unwrap_or_else(|| "dev".into())
}

/// Who the dashboard says is asking (it checked their sign-in).
fn user_and_roles(h: &HeaderMap) -> (String, Vec<String>) {
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let roles = get("x-aq-roles").split(',').map(|r| r.trim().to_string()).filter(|r| !r.is_empty()).collect();
    (get("x-aq-user"), roles)
}

#[derive(Deserialize)]
struct PutLoops {
    tenant: Option<String>,
    app: String,
    /// `None`: back to the default.
    setting: Option<LoopSetting>,
}

/// For actions on one loop, test or change.
#[derive(Deserialize)]
struct OneId {
    tenant: Option<String>,
    id: String,
}

#[derive(Deserialize)]
struct PutTest {
    tenant: Option<String>,
    #[serde(flatten)]
    test: NewTest,
}

#[derive(Deserialize)]
struct PutPrice {
    tenant: Option<String>,
    #[serde(flatten)]
    price: NewPrice,
}

#[derive(Deserialize)]
struct Claim {
    tenant: String,
    test_id: String,
}

pub fn router(engine: Arc<Engine>, keys: KeyRing) -> Router {
    let for_proxies = Router::new()
        .route("/v1/rules", get(rules))
        .route("/v1/tests/claim", post(claim))
        .route("/v1/held", post(held))
        .with_state((engine.clone(), keys.clone()));
    Router::new()
        // For the dashboard (through its server routes).
        .route("/v1/state", get(state))
        .route("/v1/budgets", get(list_budgets).put(put_budget).delete(delete_budget))
        .route("/v1/loops", get(list_loops))
        .route("/v1/loops/settings", axum::routing::put(put_loops))
        .route("/v1/loops/stop", post(stop_loop))
        .route("/v1/tests", get(list_tests).post(start_test))
        .route("/v1/tests/stop", post(stop_test))
        .route("/v1/prices", get(list_prices).put(put_price))
        .route("/v1/changes", get(list_changes))
        .route("/v1/switches", get(list_switches))
        .route("/v1/changes/undo", post(undo))
        // For the control and account services.
        .route("/internal/manage", post(manage))
        .route("/internal/may/{action}", get(may))
        .layer(middleware::from_fn(move |req: Request, next: Next| {
            let keys = keys.clone();
            async move {
                let key = req.headers().get("x-api-key").and_then(|v| v.to_str().ok()).map(str::to_string);
                // Customer keys are not enough here: these routes are for our own services.
                if keys.identify(key.as_deref()).await == Caller::Internal {
                    next.run(req).await
                } else {
                    (StatusCode::UNAUTHORIZED, "bad api key").into_response()
                }
            }
        }))
        .with_state(engine)
        .merge(for_proxies)
        .route("/healthz", get(|| async { "ok" }))
}

/// Rules for one customer's proxy. A customer key only ever sees its own rules.
async fn rules(
    State((e, keys)): State<(Arc<Engine>, KeyRing)>,
    headers: HeaderMap,
    Query(q): Query<TenantQuery>,
) -> Response {
    let asked = tenant(q.tenant);
    match keys.identify(headers.get("x-api-key").and_then(|v| v.to_str().ok())).await {
        Caller::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "try again").into_response(),
        // Said plainly, so the old proxy stops instead of carrying on without rules.
        Caller::Revoked => {
            (StatusCode::UNAUTHORIZED, Json(json!({"error": "this connection was replaced", "code": aq_types::CONNECTION_REPLACED}))).into_response()
        }
        caller if caller.may_act_for(&asked) => Json(e.rules(&asked).await).into_response(),
        _ => (StatusCode::UNAUTHORIZED, "bad api key").into_response(),
    }
}

/// One more copied call for a running test? Asked by the customer's proxy.
async fn claim(
    State((e, keys)): State<(Arc<Engine>, KeyRing)>,
    headers: HeaderMap,
    Json(c): Json<Claim>,
) -> Response {
    match keys.identify(headers.get("x-api-key").and_then(|v| v.to_str().ok())).await {
        Caller::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "try again").into_response(),
        caller if caller.may_act_for(&c.tenant) => match e.claim_call(&c.tenant, &c.test_id).await {
            Ok(go) => Json(json!({"go": go})).into_response(),
            Err(err) => failed(err),
        },
        _ => (StatusCode::UNAUTHORIZED, "bad api key").into_response(),
    }
}

fn failed(e: anyhow::Error) -> Response {
    tracing::warn!(error = %e, "request failed");
    (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": "try again in a moment"}))).into_response()
}

/// Turns the engine's answer into a response.
fn answer<T: serde::Serialize>(r: anyhow::Result<Result<T, String>>) -> Response {
    match r {
        Ok(Ok(v)) => Json(json!({"ok": true, "result": v})).into_response(),
        Ok(Err(why)) if why.ends_with("only admins may do this") => refused(why),
        Ok(Err(why)) => (StatusCode::CONFLICT, Json(json!({"error": why}))).into_response(),
        Err(e) => failed(e),
    }
}

async fn list_loops(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    let (loops, settings) = e.loops(&tenant(q.tenant)).await;
    Json(json!({"loops": loops, "settings": settings})).into_response()
}

async fn put_loops(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<PutLoops>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    let setting = b.setting.map(|s| LoopSetting { app: b.app.clone(), ..s });
    answer(e.set_loop_setting(&tenant(b.tenant), (&user, &roles), &b.app, setting).await)
}

async fn stop_loop(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<OneId>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    answer(e.stop_loop(&tenant(b.tenant), (&user, &roles), &b.id).await)
}

async fn list_tests(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    Json(json!({"tests": e.tests(&tenant(q.tenant)).await})).into_response()
}

async fn start_test(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<PutTest>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    answer(e.start_test(&tenant(b.tenant), (&user, &roles), b.test).await)
}

async fn stop_test(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<OneId>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    answer(e.stop_test(&tenant(b.tenant), (&user, &roles), &b.id).await)
}

async fn list_prices(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    match e.list_prices(&tenant(q.tenant)).await {
        Ok(v) => Json(v).into_response(),
        Err(err) => failed(err),
    }
}

async fn put_price(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<PutPrice>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    answer(e.set_price(&tenant(b.tenant), (&user, &roles), b.price).await)
}

async fn list_changes(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    match e.history(&tenant(q.tenant)).await {
        Ok(changes) => Json(json!({"changes": changes})).into_response(),
        Err(err) => failed(err),
    }
}

async fn list_switches(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    match e.switches(&tenant(q.tenant)).await {
        Ok(switches) => Json(json!({"switches": switches})).into_response(),
        Err(err) => failed(err),
    }
}

async fn undo(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(b): Json<OneId>) -> Response {
    let (user, roles) = user_and_roles(&headers);
    answer(e.undo(&tenant(b.tenant), (&user, &roles), &b.id).await)
}

/// Lets other services ask the same Cedar rules.
async fn may(
    State(e): State<Arc<Engine>>,
    headers: HeaderMap,
    axum::extract::Path(action): axum::extract::Path<String>,
    Query(q): Query<AppQuery>,
) -> Response {
    let (user, roles) = user_and_roles(&headers);
    let what = match action.as_str() {
        "roll_back" => Some(Manage::RollBack),
        "manage_team" => Some(Manage::ManageTeam),
        "launch_gpu" => Some(Manage::LaunchGpu),
        _ => None,
    };
    let allowed = what.is_some_and(|w| e.may(&user, &roles, w, &q.app));
    Json(json!({"allowed": allowed})).into_response()
}

/// How many calls a customer's proxy is holding. A customer key reports only its own.
async fn held(
    State((e, keys)): State<(Arc<Engine>, KeyRing)>,
    headers: HeaderMap,
    Json(r): Json<HeldReport>,
) -> Response {
    let asked = tenant(r.tenant);
    match keys.identify(headers.get("x-api-key").and_then(|v| v.to_str().ok())).await {
        Caller::Unavailable => return (StatusCode::SERVICE_UNAVAILABLE, "try again").into_response(),
        caller if caller.may_act_for(&asked) => {}
        _ => return (StatusCode::UNAUTHORIZED, "bad api key").into_response(),
    }
    // Kept in memory, so sizes are limited.
    if r.instance.is_empty() || r.instance.len() > 100 || r.apps.len() > 1_000 || r.apps.keys().any(|a| a.len() > 200) {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "bad report"}))).into_response();
    }
    e.report_held(&asked, &r.instance, &r.apps).await;
    Json(json!({"ok": true})).into_response()
}

async fn state(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    let (apps, budgets) = e.views(&tenant(q.tenant)).await;
    Json(json!({"apps": apps, "budgets": budgets})).into_response()
}

async fn list_budgets(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    Json(e.views(&tenant(q.tenant)).await.1).into_response()
}

fn refused(msg: String) -> Response {
    (StatusCode::FORBIDDEN, Json(json!({"error": msg}))).into_response()
}

async fn put_budget(State(e): State<Arc<Engine>>, headers: HeaderMap, Json(body): Json<PutBudget>) -> Response {
    let t = tenant(body.tenant);
    let (user, roles) = user_and_roles(&headers);
    if !e.may(&user, &roles, Manage::EditBudget, &body.budget.app) {
        return refused("only admins may change budgets".into());
    }
    match e.put_budget(&t, &user, body.budget).await {
        Ok(()) => {
            let _ = e.tick(&t, true).await;
            Json(json!({"ok": true})).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({"error": err.to_string()}))).into_response(),
    }
}

async fn delete_budget(State(e): State<Arc<Engine>>, headers: HeaderMap, Query(q): Query<AppQuery>) -> Response {
    let t = tenant(q.tenant);
    let (user, roles) = user_and_roles(&headers);
    if !e.may(&user, &roles, Manage::EditBudget, &q.app) {
        return refused("only admins may change budgets".into());
    }
    match e.delete_budget(&t, &user, &q.app).await {
        Ok(()) => {
            let _ = e.tick(&t, true).await;
            Json(json!({"ok": true})).into_response()
        }
        Err(err) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": err.to_string()}))).into_response(),
    }
}

async fn manage(State(e): State<Arc<Engine>>, Json(req): Json<ManageRequest>) -> Response {
    match e.manage(req).await {
        Ok(Ok(applied)) => Json(json!({"ok": true, "applied": applied})).into_response(),
        Ok(Err(why)) => refused(why),
        Err(err) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": err.to_string()}))).into_response(),
    }
}
