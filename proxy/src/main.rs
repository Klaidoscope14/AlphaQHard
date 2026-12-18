use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .without_time() // Lambda and CloudWatch add their own timestamps
        .init();
    let cfg = proxy::Config::from_env();
    if cfg.lambda {
        tracing::info!(upstream = %cfg.upstream_base, "proxy starting in AWS Lambda");
        return proxy::lambda::run(proxy::build(cfg)).await;
    }
    let listener = tokio::net::TcpListener::bind(&cfg.listen).await?;
    tracing::info!(listen = %cfg.listen, upstream = %cfg.upstream_base, "proxy started");
    axum::serve(listener, proxy::build(cfg)).await?;
    Ok(())
}
