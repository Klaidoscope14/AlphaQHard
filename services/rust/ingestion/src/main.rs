use aq_store::{keys::KeyRing, runtime};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listen = std::env::var("INGEST_LISTEN").unwrap_or_else(|_| "127.0.0.1:8081".into());
    runtime::healthcheck_if_asked(&listen);
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let db = aq_store::dynamodb().await;
    let keys = KeyRing::new(db.clone(), &std::env::var("AQ_API_KEY").unwrap_or_else(|_| "dev-key".into()));
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!(%listen, "ingestion started");
    axum::serve(listener, ingestion::router(ingestion::AppState { db, keys }))
        .with_graceful_shutdown(runtime::stop_signal())
        .await
}
