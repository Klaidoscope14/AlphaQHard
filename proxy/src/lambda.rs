//! Runs the proxy inside AWS Lambda behind a function URL with streaming
//! responses, so answers still arrive word by word.
//!
//! The same program is also registered as a Lambda extension. Lambda then waits
//! for us after each answer, and that is when usage is sent: the app does not
//! wait for it.

use std::convert::Infallible;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::body::Body;
use futures::StreamExt;
use lambda_extension::{Extension, LambdaEvent, NextEvent};
use lambda_http::tower::ServiceExt;
use tracing::{info, warn};

use crate::Background;

/// Hands Lambda requests to the same routes the server uses.
pub async fn run(router: Router, background: Background) -> Result<(), lambda_http::Error> {
    let after = background.after.clone();
    let service = lambda_http::service_fn(move |req: lambda_http::Request| {
        let (router, busy) = (router.clone(), after.call());
        async move {
            let (parts, body) = req.into_parts();
            let bytes: Vec<u8> = match body {
                lambda_http::Body::Text(t) => t.into_bytes(),
                lambda_http::Body::Binary(b) => b,
                _ => Vec::new(),
            };
            let (parts, body) = router.oneshot(axum::http::Request::from_parts(parts, Body::from(bytes))).await?.into_parts();
            // The call is over when its answer is, not when the answer begins.
            let body = body.into_data_stream().map(move |part| {
                let _until_the_end = &busy;
                part
            });
            Ok::<_, Infallible>(axum::http::Response::from_parts(parts, Body::from_stream(body)))
        }
    });

    let (b, seen) = (background.clone(), Arc::new(AtomicU64::new(0)));
    let extension = Extension::new().with_extension_name("aq-usage").with_events(&["INVOKE"]).with_events_processor(
        lambda_extension::service_fn(move |event: LambdaEvent| {
            let (b, seen) = (b.clone(), seen.clone());
            async move {
                if let NextEvent::Invoke(e) = event.next {
                    b.finish(&seen, e.deadline_ms).await;
                }
                Ok::<_, Infallible>(())
            }
        }),
    );
    match extension.register().await {
        Ok(extension) => {
            background.after.enable();
            tokio::spawn(send_before_stopping(background));
            tokio::try_join!(lambda_http::run_with_streaming_response(service), extension.run())?;
            Ok(())
        }
        Err(e) => {
            // Slower, but nothing is lost: usage is sent before each answer ends.
            warn!(error = %e, "could not register as an extension; apps will wait for usage to be sent");
            lambda_http::run_with_streaming_response(service).await
        }
    }
}

impl Background {
    /// After an answer: waits for what the call started, then sends usage.
    pub async fn finish(&self, seen: &AtomicU64, deadline_ms: u64) {
        let n = seen.load(Ordering::Relaxed) + 1;
        // Lambda tells us about a call at the same moment as the routes get it. If
        // it never reaches them (an unreadable request), do not wait forever.
        let _ = tokio::time::timeout(Duration::from_secs(2), self.after.arrived(n)).await;
        seen.store(n.max(self.after.calls()), Ordering::Relaxed);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        let left = Duration::from_millis(deadline_ms.saturating_sub(now + 3000));
        if tokio::time::timeout(left, self.after.idle()).await.is_err() {
            warn!("still busy when the time ran out; its usage goes with the next call");
        }
        self.usage.flush().await;
    }
}

/// Lambda asks a copy it retires to stop, and gives it half a second.
async fn send_before_stopping(background: Background) {
    let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) else { return };
    term.recv().await;
    info!("stopping: sending what is left");
    let _ = tokio::time::timeout(Duration::from_millis(400), background.usage.flush()).await;
    std::process::exit(0);
}
