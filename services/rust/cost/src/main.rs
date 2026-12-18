use std::sync::Arc;

use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let prices_file = std::env::var("PRICES_FILE").unwrap_or_else(|_| "config/prices.json".into());
    let prices = cost::pricing::Prices::from_json(&std::fs::read_to_string(&prices_file)?)?;
    let db = aq_store::dynamodb().await;

    let consumer = cost::consumer::Consumer {
        db: db.clone(),
        streams: aq_store::dynamodb_streams().await,
        prices: Arc::new(prices),
    };
    tokio::spawn(consumer.run());

    let listen = std::env::var("COST_LISTEN").unwrap_or_else(|_| "127.0.0.1:8082".into());
    let tz_offset_min = std::env::var("TZ_OFFSET_MIN").ok().and_then(|v| v.parse().ok()).unwrap_or(330);
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!(%listen, %prices_file, "cost service started");
    let api_key = std::sync::Arc::new(std::env::var("AQ_API_KEY").unwrap_or_else(|_| "dev-key".into()));
    axum::serve(listener, cost::api::router(cost::api::ApiState { db, api_key, tz_offset_min })).await?;
    Ok(())
}
