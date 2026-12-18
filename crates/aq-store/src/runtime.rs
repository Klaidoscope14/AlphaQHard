//! Start and stop helpers shared by the Rust services.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;

/// `service healthcheck` asks the running service for /healthz and exits 0 or
/// 1. ECS runs it inside the container, which has no curl.
pub fn healthcheck_if_asked(listen: &str) {
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        std::process::exit(if healthy(listen) { 0 } else { 1 });
    }
}

fn healthy(listen: &str) -> bool {
    let port = listen.rsplit(':').next().unwrap_or("80");
    let Ok(addr) = format!("127.0.0.1:{port}").parse() else { return false };
    let wait = Duration::from_secs(3);
    let Ok(mut s) = TcpStream::connect_timeout(&addr, wait) else { return false };
    let _ = s.set_read_timeout(Some(wait));
    let mut head = [0u8; 12];
    s.write_all(b"GET /healthz HTTP/1.0\r\nHost: localhost\r\n\r\n").is_ok()
        && s.read_exact(&mut head).is_ok()
        && head.ends_with(b" 200")
}

/// Resolves when the service is asked to stop (Ctrl+C, or SIGTERM from ECS).
pub async fn stop_signal() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
    tracing::info!("stopping: finishing work in progress");
}
