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
        let (router, background) = proxy::build_for_lambda(cfg);
        return proxy::lambda::run(router, background).await;
    }
    let listener = tokio::net::TcpListener::bind(&cfg.listen).await?;
    tracing::info!(listen = %cfg.listen, upstream = %cfg.upstream_base, "proxy started");
    let (router, sender) = proxy::build_with_sender(cfg);
    axum::serve(listener, router).with_graceful_shutdown(stop_signal()).await?;
    // Every request is done, so the sender sends what is queued and ends.
    if let Some(task) = sender {
        let _ = tokio::time::timeout(std::time::Duration::from_secs(8), task).await;
    }
    Ok(())
}

/// Resolves on Ctrl+C, or SIGTERM (how ECS asks a container to stop).
async fn stop_signal() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
    tracing::info!("stopping: finishing requests and sending queued usage");
}
