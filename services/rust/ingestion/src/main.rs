use std::sync::Arc;

use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let listen = std::env::var("INGEST_LISTEN").unwrap_or_else(|_| "127.0.0.1:8081".into());
    let state = ingestion::AppState {
        db: aq_store::dynamodb().await,
        api_key: Arc::new(std::env::var("AQ_API_KEY").unwrap_or_else(|_| "dev-key".into())),
    };
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!(%listen, "ingestion started");
    axum::serve(listener, ingestion::router(state)).await
}
