//! Sends usage events to our platform in the background.
//!
//! Fail-open: the app's AI requests never wait for this. If our platform is
//! unreachable, events are kept up to a limit, then the oldest are dropped.

use std::collections::VecDeque;
use std::time::Duration;

use aq_types::{EventBatch, UsageEvent};
use tokio::sync::mpsc;
use tracing::{debug, warn};

/// Most events kept while our platform is unreachable.
const MAX_BACKLOG: usize = 10_000;

#[derive(Clone)]
pub struct EventSender {
    tx: mpsc::Sender<UsageEvent>,
}

impl EventSender {
    /// Queues an event. Never blocks; drops it if the queue is full.
    pub fn send(&self, event: UsageEvent) {
        if self.tx.try_send(event).is_err() {
            warn!("usage queue full or closed; dropped one event");
        }
    }
}

pub struct FlushSettings {
    pub ingest_url: String,
    pub api_key: String,
    pub interval: Duration,
    pub batch_size: usize,
}

/// Starts the background sender and returns the handle used to queue events.
pub fn start(http: reqwest::Client, settings: FlushSettings) -> EventSender {
    let (tx, rx) = mpsc::channel(MAX_BACKLOG);
    tokio::spawn(run(rx, http, settings));
    EventSender { tx }
}

async fn run(mut rx: mpsc::Receiver<UsageEvent>, http: reqwest::Client, s: FlushSettings) {
    let mut backlog: VecDeque<UsageEvent> = VecDeque::new();
    let mut tick = tokio::time::interval(s.interval);
    loop {
        tokio::select! {
            got = rx.recv() => match got {
                Some(ev) => {
                    if backlog.len() >= MAX_BACKLOG {
                        backlog.pop_front();
                        warn!("usage backlog full; dropped oldest event");
                    }
                    backlog.push_back(ev);
                    if backlog.len() < s.batch_size { continue; }
                }
                None => { flush(&http, &s, &mut backlog).await; return; }
            },
            _ = tick.tick() => {}
        }
        flush(&http, &s, &mut backlog).await;
    }
}

async fn flush(http: &reqwest::Client, s: &FlushSettings, backlog: &mut VecDeque<UsageEvent>) {
    while !backlog.is_empty() {
        let n = backlog.len().min(s.batch_size);
        let batch = EventBatch { events: backlog.iter().take(n).cloned().collect() };
        let sent = http
            .post(&s.ingest_url)
            .header("x-api-key", &s.api_key)
            .json(&batch)
            .timeout(Duration::from_secs(5))
            .send()
            .await;
        match sent {
            Ok(r) if r.status().is_success() => {
                backlog.drain(..n);
                debug!(count = n, "sent usage events");
            }
            Ok(r) => {
                warn!(status = %r.status(), kept = backlog.len(), "ingestion refused events; will retry");
                return;
            }
            Err(e) => {
                warn!(error = %e, kept = backlog.len(), "ingestion unreachable; will retry");
                return;
            }
        }
    }
}
