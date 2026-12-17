use std::sync::Arc;
use std::time::Duration;

use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let var = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());

    let policy_file = var("POLICY_FILE", "config/policies/limits.cedar");
    let policies = limit::policy::Policies::parse(&std::fs::read_to_string(&policy_file)?)?;
    let prices = aq_types::pricing::Prices::from_json(&std::fs::read_to_string(var("PRICES_FILE", "config/prices.json"))?)?;
    let settings = limit::engine::Settings {
        cost_url: var("COST_URL", "http://127.0.0.1:8082"),
        control_url: var("CONTROL_URL", "http://127.0.0.1:8084"),
        notify_url: var("NOTIFY_URL", "http://127.0.0.1:8085"),
        api_key: var("AQ_API_KEY", "dev-key"),
        tenants: var("TENANTS", "dev").split(',').map(|s| s.trim().to_string()).collect(),
        tick: Duration::from_millis(var("LIMIT_TICK_MS", "2000").parse().unwrap_or(2000)),
    };
    let engine = Arc::new(limit::engine::Engine::new(aq_store::dynamodb().await, policies, prices, settings).await?);
    tokio::spawn({
        let e = engine.clone();
        async move { e.run().await }
    });

    let listen = var("LIMIT_LISTEN", "127.0.0.1:8083");
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!(%listen, %policy_file, "limit service started");
    axum::serve(listener, limit::api::router(engine)).await?;
    Ok(())
}
