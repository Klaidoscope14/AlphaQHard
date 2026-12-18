//! HTTP API of the limit service. Every route needs the internal API key.

use std::sync::Arc;

use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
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

pub fn router(engine: Arc<Engine>) -> Router {
    let key = Arc::new(engine.settings.api_key.clone());
    Router::new()
        // For proxies.
        .route("/v1/rules", get(rules))
        .route("/v1/held", post(held))
        // For the dashboard (through the control page's server routes).
        .route("/v1/state", get(state))
        .route("/v1/budgets", get(list_budgets).put(put_budget).delete(delete_budget))
        // For the control service.
        .route("/internal/manage", post(manage))
        .layer(middleware::from_fn(move |req: Request, next: Next| {
            let key = key.clone();
            async move {
                let ok = req.headers().get("x-api-key").and_then(|v| v.to_str().ok()) == Some(key.as_str());
                if ok { next.run(req).await } else { (StatusCode::UNAUTHORIZED, "bad api key").into_response() }
            }
        }))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(engine)
}

async fn rules(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    Json(e.rules(&tenant(q.tenant)).await).into_response()
}

async fn held(State(e): State<Arc<Engine>>, Json(r): Json<HeldReport>) -> Response {
    if r.instance.is_empty() || r.instance.len() > 100 || r.apps.len() > 1_000 {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "bad report"}))).into_response();
    }
    e.report_held(&tenant(r.tenant), &r.instance, &r.apps).await;
    Json(json!({"ok": true})).into_response()
}

async fn state(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    let (apps, budgets) = e.views(&tenant(q.tenant)).await;
    Json(json!({"apps": apps, "budgets": budgets})).into_response()
}

async fn list_budgets(State(e): State<Arc<Engine>>, Query(q): Query<TenantQuery>) -> Response {
    Json(e.views(&tenant(q.tenant)).await.1).into_response()
}

async fn put_budget(State(e): State<Arc<Engine>>, Json(body): Json<PutBudget>) -> Response {
    let t = tenant(body.tenant);
    match e.put_budget(&t, body.budget).await {
        Ok(()) => {
            let _ = e.tick(&t).await;
            Json(json!({"ok": true})).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({"error": err.to_string()}))).into_response(),
    }
}

async fn delete_budget(State(e): State<Arc<Engine>>, Query(q): Query<AppQuery>) -> Response {
    let t = tenant(q.tenant);
    match e.delete_budget(&t, &q.app).await {
        Ok(()) => {
            let _ = e.tick(&t).await;
            Json(json!({"ok": true})).into_response()
        }
        Err(err) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": err.to_string()}))).into_response(),
    }
}

async fn manage(State(e): State<Arc<Engine>>, Json(req): Json<ManageRequest>) -> Response {
    match e.manage(req).await {
        Ok(Ok(())) => Json(json!({"ok": true})).into_response(),
        Ok(Err(refused)) => (StatusCode::FORBIDDEN, Json(json!({"error": refused}))).into_response(),
        Err(err) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": err.to_string()}))).into_response(),
    }
}
