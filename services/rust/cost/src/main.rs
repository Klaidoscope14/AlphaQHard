use aq_store::{lease::Lease, prices::PriceBook, runtime};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let listen = std::env::var("COST_LISTEN").unwrap_or_else(|_| "127.0.0.1:8082".into());
    runtime::healthcheck_if_asked(&listen);
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let prices_file = std::env::var("PRICES_FILE").unwrap_or_else(|_| "config/prices.json".into());
    let shared = cost::pricing::Prices::from_json(&std::fs::read_to_string(&prices_file)?)?;
    let db = aq_store::dynamodb().await;
    let prices = PriceBook::new(db.clone(), shared);

    let lease = Lease::new(db.clone(), "cost-stream");
    lease.keep();
    let consumer = cost::consumer::Consumer {
        db: db.clone(),
        streams: aq_store::dynamodb_streams().await,
        prices: prices.clone(),
        lease: lease.clone(),
        metrics: std::env::var("AQ_METRICS").is_ok_and(|v| v == "1"),
    };
    tokio::spawn(consumer.run());

    let tz_offset_min = std::env::var("TZ_OFFSET_MIN").ok().and_then(|v| v.parse().ok()).unwrap_or(330);
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!(%listen, %prices_file, "cost service started");
    let api_key = std::sync::Arc::new(std::env::var("AQ_API_KEY").unwrap_or_else(|_| "dev-key".into()));
    axum::serve(listener, cost::api::router(cost::api::ApiState { db, api_key, prices, days: Default::default(), tz_offset_min }))
        .with_graceful_shutdown(runtime::stop_signal())
        .await?;
    lease.release().await;
    Ok(())
}
