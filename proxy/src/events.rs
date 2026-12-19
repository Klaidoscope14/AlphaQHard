//! Sends usage events to our platform.
//!
//! - **Server** mode: queued and sent in batches by a background task; the
//!   app's requests never wait. If our platform is unreachable, events are
//!   kept up to a limit, then the oldest are dropped.
//! - **Lambda** mode: Lambda freezes between requests, so each event is sent
//!   before the request finishes (a short wait, at most 2 s). If that fails, it
//!   is kept and sent again with the next call. AWS can retire an idle copy of
//!   the proxy at any time; events it still keeps are then lost.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use aq_types::{EventBatch, IngestResult, UsageEvent};
use tokio::sync::mpsc;
use tracing::{debug, error, warn};

/// Most events kept while our platform is unreachable.
const MAX_BACKLOG: usize = 10_000;
/// Most events sent with one call in Lambda mode, so catching up stays quick.
const DIRECT_BATCH: usize = 100;

#[derive(Clone)]
pub enum EventSender {
    Queue(mpsc::Sender<UsageEvent>),
    Direct(Arc<Direct>),
}

pub struct Direct {
    http: reqwest::Client,
    ingest_url: String,
    api_key: String,
    /// Events our platform has not accepted yet, oldest first.
    unsent: Mutex<VecDeque<UsageEvent>>,
}

impl EventSender {
    /// Hands over an event: queued (server) or sent now (Lambda). Never fails the request.
    pub async fn send(&self, mut event: UsageEvent) {
        event.clean();
        match self {
            EventSender::Queue(tx) => {
                if tx.try_send(event).is_err() {
                    warn!("usage queue full or closed; dropped one event");
                }
            }
            EventSender::Direct(direct) => direct.send(event).await,
        }
    }
}

impl Direct {
    /// Sends this event, with any kept from earlier calls. Sending one twice is
    /// safe: ingestion stores each event id once.
    async fn send(&self, event: UsageEvent) {
        let events: Vec<UsageEvent> = {
            let mut unsent = self.unsent.lock().unwrap_or_else(|e| e.into_inner());
            unsent.push_back(event);
            let n = unsent.len().min(DIRECT_BATCH);
            unsent.drain(..n).collect()
        };
        let batch = EventBatch { events };
        let sent = self
            .http
            .post(&self.ingest_url)
            .header("x-api-key", &self.api_key)
            .json(&batch)
            .timeout(Duration::from_secs(2))
            .send()
            .await;
        match sent {
            Ok(r) if r.status().is_success() => return report_rejected(r).await,
            Ok(r) => warn!(status = %r.status(), "ingestion refused events; will retry with the next call"),
            Err(e) => warn!(error = %e, "ingestion unreachable; will retry with the next call"),
        }
        let mut unsent = self.unsent.lock().unwrap_or_else(|e| e.into_inner());
        for event in batch.events.into_iter().rev() {
            unsent.push_front(event);
        }
        while unsent.len() > MAX_BACKLOG {
            unsent.pop_front();
            warn!("usage backlog full; dropped oldest event");
        }
    }
}

/// A refused event is a call nobody counts, so it must not go by in silence.
async fn report_rejected(answer: reqwest::Response) {
    if let Ok(IngestResult { rejected: 1.., .. }) = answer.json().await {
        error!("our platform refused some usage events (its log says why); those calls are in no budget");
    }
}

/// Lambda mode: send each event before the request ends.
pub fn direct(http: reqwest::Client, ingest_url: String, api_key: String) -> EventSender {
    EventSender::Direct(Arc::new(Direct { http, ingest_url, api_key, unsent: Mutex::default() }))
}

pub struct FlushSettings {
    pub ingest_url: String,
    pub api_key: String,
    pub interval: Duration,
    pub batch_size: usize,
}

/// Starts the background sender and returns the handle used to queue events.
/// The task ends, after sending what is queued, once every handle is dropped.
pub fn start(http: reqwest::Client, settings: FlushSettings) -> (EventSender, tokio::task::JoinHandle<()>) {
    let (tx, rx) = mpsc::channel(MAX_BACKLOG);
    let task = tokio::spawn(run(rx, http, settings));
    (EventSender::Queue(tx), task)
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
                report_rejected(r).await;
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
