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

pub fn router(engine: Arc<Engine>, keys: KeyRing) -> Router {
    let for_proxies = Router::new().route("/v1/rules", get(rules)).with_state((engine.clone(), keys.clone()));
    Router::new()
        // For the dashboard (through its server routes).
        .route("/v1/state", get(state))
        .route("/v1/budgets", get(list_budgets).put(put_budget).delete(delete_budget))
        // For the control service.
        .route("/internal/manage", post(manage))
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
        caller if caller.may_act_for(&asked) => Json(e.rules(&asked).await).into_response(),
        _ => (StatusCode::UNAUTHORIZED, "bad api key").into_response(),
    }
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
    if !e.may_edit_budget(&user, &roles, &body.budget.app) {
        return refused("only admins may change budgets".into());
    }
    match e.put_budget(&t, body.budget).await {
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
    if !e.may_edit_budget(&user, &roles, &q.app) {
        return refused("only admins may change budgets".into());
    }
    match e.delete_budget(&t, &q.app).await {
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
