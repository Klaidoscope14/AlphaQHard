//! Reads new usage events from the `usage_events` table's stream, prices
//! them, and adds them to the per-minute totals.
//!
//! Each event is applied exactly once: the event is marked "costed" in the
//! same transaction that adds it to the totals, so re-reading the stream
//! (e.g. after a restart) changes nothing. Events are counted up to about 96
//! to a transaction (see `batch`); a batch with an event already counted is
//! refused whole and counted again one event at a time.
//!
//! Only the copy holding the lease reads. It saves how far it got in each
//! shard, so a restart or takeover continues there instead of re-reading a day.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aq_store::lease::{LEASES, Lease};
use aq_types::UsageEvent;
use aq_types::pricing::Prices;
use aws_sdk_dynamodb::error::SdkError;
use aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError;
use aws_sdk_dynamodb::types::{AttributeValue, TransactWriteItem, Update};
use aws_sdk_dynamodbstreams::types::{AttributeValue as StreamValue, OperationType, ShardIteratorType};
use tracing::{debug, error, info, warn};

use aq_store::prices::PriceBook;

use crate::batch::{self, Batch};

/// Loops are forgotten this long after their last call.
const LOOP_KEEP_DAYS: u64 = 7;

pub struct Consumer {
    pub db: aws_sdk_dynamodb::Client,
    pub streams: aws_sdk_dynamodbstreams::Client,
    pub prices: PriceBook,
    pub lease: Lease,
    /// Print a once-a-minute lag metric (CloudWatch reads it from the logs).
    pub metrics: bool,
}

fn unix_s() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// What happened to one event.
#[derive(Debug, PartialEq, Eq)]
pub enum Applied {
    Added,
    AlreadyCounted,
    /// The database will never take it, however often we try.
    Unfit,
}


impl Consumer {
    /// Runs forever, polling the stream about once a second.
    pub async fn run(self) {
        // Shard id -> next iterator (None once a closed shard is fully read).
        let mut shards: HashMap<String, Option<String>> = HashMap::new();
        let mut last_metric = Instant::now();
        let mut worst_lag_s = 0;
        loop {
            if !self.lease.held() {
                shards.clear(); // start from the saved position when it is our turn
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
            match self.poll(&mut shards).await {
                Ok(lag_s) => {
                    worst_lag_s = worst_lag_s.max(lag_s);
                    if self.metrics && last_metric.elapsed() >= Duration::from_secs(60) {
                        print_lag(worst_lag_s);
                        (last_metric, worst_lag_s) = (Instant::now(), 0);
                    }
                }
                Err(e) => {
                    // No metric while failing: the missing data raises the alarm.
                    warn!(error = %e, "stream poll failed; retrying");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
            tokio::time::sleep(Duration::from_millis(1000)).await;
        }
    }

    /// Where to start reading a shard: after the last saved position, or at
    /// the beginning if there is none or it is too old to continue from.
    async fn iterator_for(&self, arn: &str, shard: &str) -> anyhow::Result<Option<String>> {
        let saved = self
            .db
            .get_item()
            .table_name(LEASES)
            .key("pk", AttributeValue::S("CHECKPOINT".into()))
            .key("sk", AttributeValue::S(shard.into()))
            .send()
            .await?
            .item
            .and_then(|it| it.get("sequence")?.as_s().ok().cloned());
        let ask = || self.streams.get_shard_iterator().stream_arn(arn).shard_id(shard);
        if let Some(seq) = saved {
            let after = ask().shard_iterator_type(ShardIteratorType::AfterSequenceNumber).sequence_number(seq);
            match after.send().await {
                Ok(out) => {
                    info!(shard, "continuing from the saved position");
                    return Ok(out.shard_iterator);
                }
                Err(e) => debug!(shard, error = %e, "saved position expired; reading from the start"),
            }
        }
        Ok(ask().shard_iterator_type(ShardIteratorType::TrimHorizon).send().await?.shard_iterator)
    }

    async fn save_position(&self, shard: &str, sequence: &str) -> anyhow::Result<()> {
        self.db
            .put_item()
            .table_name(LEASES)
            .item("pk", AttributeValue::S("CHECKPOINT".into()))
            .item("sk", AttributeValue::S(shard.into()))
            .item("sequence", AttributeValue::S(sequence.into()))
            // Stream records live 24 h, so older positions are useless.
            .item("ttl", AttributeValue::N((unix_s() + 2 * 86_400).to_string()))
            .send()
            .await?;
        Ok(())
    }

    /// Reads every shard once. Returns how many seconds ago the newest record
    /// it handled was written (0 if there was nothing new).
    async fn poll(&self, shards: &mut HashMap<String, Option<String>>) -> anyhow::Result<u64> {
        let table = self.db.describe_table().table_name(aq_store::USAGE_EVENTS).send().await?;
        let arn = table
            .table()
            .and_then(|t| t.latest_stream_arn())
            .ok_or_else(|| anyhow::anyhow!("usage_events has no stream"))?
            .to_string();

        // Find shards we have not seen yet and start them from the beginning.
        let mut start: Option<String> = None;
        loop {
            let out = self.streams.describe_stream().stream_arn(&arn).set_exclusive_start_shard_id(start).send().await?;
            let Some(desc) = out.stream_description() else { break };
            for shard in desc.shards() {
                let Some(id) = shard.shard_id() else { continue };
                if !shards.contains_key(id) {
                    shards.insert(id.to_string(), self.iterator_for(&arn, id).await?);
                }
            }
            start = desc.last_evaluated_shard_id().map(str::to_string);
            if start.is_none() {
                break;
            }
        }

        let mut lost = Vec::new();
        let mut lag_s = 0;
        let mut failed = None;
        for (id, iterator) in shards.iter_mut() {
            let Some(current) = iterator.clone() else { continue };
            match self.streams.get_records().shard_iterator(current).limit(1000).send().await {
                Ok(out) => {
                    let mut events = Vec::new();
                    for record in out.records() {
                        if record.event_name() != Some(&OperationType::Insert) {
                            continue;
                        }
                        let Some(image) = record.dynamodb().and_then(|d| d.new_image()) else { continue };
                        let Some(ev) = aq_store::item_to_event(&to_table_item(image)) else {
                            warn!("stream record is not a usage event");
                            continue;
                        };
                        events.push(ev);
                    }
                    if let Err(e) = self.apply_all(&events).await {
                        // Read again next time. The other shards hold other
                        // customers' calls, so they go on.
                        failed.get_or_insert(e);
                        continue;
                    }
                    if let Some(last) = out.records().last().and_then(|r| r.dynamodb()) {
                        if let Some(seq) = last.sequence_number() {
                            self.save_position(id, seq).await?;
                        }
                        if let Some(at) = last.approximate_creation_date_time() {
                            lag_s = lag_s.max(unix_s().saturating_sub(at.secs().max(0) as u64));
                        }
                    }
                    *iterator = out.next_shard_iterator().map(str::to_string);
                }
                Err(e) => {
                    // Usually an expired iterator: forget the shard and re-read it.
                    // Safe, because applying an event twice changes nothing.
                    debug!(shard = %id, error = %e, "shard read failed; will restart it");
                    lost.push(id.clone());
                }
            }
        }
        for id in lost {
            shards.remove(&id);
        }
        failed.map_or(Ok(lag_s), Err)
    }

    /// Prices events and adds them to the totals, each once, in batches.
    pub async fn apply_all(&self, events: &[UsageEvent]) -> anyhow::Result<()> {
        let mut books = HashMap::new();
        for ev in events {
            if !books.contains_key(&ev.tenant_id) {
                books.insert(ev.tenant_id.clone(), self.book(&ev.tenant_id).await?);
            }
        }
        for b in batch::split(events, |e| batch::price(&books[&e.tenant_id], e)) {
            let written = self.write(&b).await?;
            if written != Applied::Added {
                // Read again after a restart or takeover: find which are new.
                // Or one of them cannot be stored: find which.
                debug!(events = b.events.len(), ?written, "batch not taken as a whole; counting one by one");
                for (ev, _) in &b.events {
                    if self.apply(ev).await? == Applied::Unfit {
                        // Left out, so that one bad event cannot stop the counting.
                        error!(tenant = %ev.tenant_id, event_id = %ev.event_id, "this call could not be counted and was skipped");
                    }
                }
                // Also when every event was counted: a crash may have come
                // between counting and raising.
                self.raise_loops(&b).await?;
            }
        }
        Ok(())
    }

    /// What a customer pays. A call's cost is fixed once it is counted, so we
    /// wait rather than guess when their own prices cannot be read.
    async fn book(&self, tenant: &str) -> anyhow::Result<Arc<Prices>> {
        self.prices.known(tenant).await.ok_or_else(|| anyhow::anyhow!("the prices of {tenant} could not be read"))
    }

    /// Prices one event and adds it to the totals, once.
    pub async fn apply(&self, ev: &UsageEvent) -> anyhow::Result<Applied> {
        let prices = self.book(&ev.tenant_id).await?;
        let mut b = Batch::default();
        b.add(ev, batch::price(&prices, ev));
        self.write(&b).await
    }

    /// One transaction: every event marked counted, and every total added.
    async fn write(&self, b: &Batch<'_>) -> anyhow::Result<Applied> {
        let n = |v: u64| AttributeValue::N(v.to_string());
        let s = |v: &str| AttributeValue::S(v.to_string());
        let mut items = Vec::with_capacity(b.items());
        for (ev, cost) in &b.events {
            let mark = Update::builder()
                .table_name(aq_store::USAGE_EVENTS)
                .key("pk", s(&ev.tenant_id))
                .key("sk", s(&aq_store::event_sort_key(ev)))
                // Placeholder names avoid clashes with DynamoDB's reserved words.
                .update_expression("SET #cost = :c, #priced = :p, #costed = :t")
                .condition_expression("attribute_exists(pk) AND attribute_not_exists(#costed)")
                .expression_attribute_names("#cost", "cost_nusd")
                .expression_attribute_names("#priced", "priced")
                .expression_attribute_names("#costed", "costed")
                .expression_attribute_values(":c", n(cost.unwrap_or(0)))
                .expression_attribute_values(":p", AttributeValue::Bool(cost.is_some()))
                .expression_attribute_values(":t", AttributeValue::Bool(true))
                .build()?;
            items.push(TransactWriteItem::builder().update(mark).build());
        }
        for ((tenant, sk), m) in &b.minutes {
            let update = Update::builder()
                .table_name(aq_store::COST_BY_MINUTE)
                .key("pk", s(tenant))
                .key("sk", s(sk))
                .update_expression(
                    "ADD #cost :c, #req :req, #in :in, #out :out, #unpriced :up, #unmeasured :um, #sw :sw, #cuts :cuts \
                     SET #app = :app, #ver = :ver, #model = :model, #minute = :min",
                )
                .expression_attribute_names("#cost", "cost_nusd")
                .expression_attribute_names("#req", "requests")
                .expression_attribute_names("#in", "input_tokens")
                .expression_attribute_names("#out", "output_tokens")
                .expression_attribute_names("#unpriced", "unpriced")
                .expression_attribute_names("#app", "app")
                .expression_attribute_names("#ver", "version")
                .expression_attribute_names("#model", "model")
                .expression_attribute_names("#minute", "minute")
                .expression_attribute_names("#unmeasured", "unmeasured")
                .expression_attribute_names("#sw", "switched")
                .expression_attribute_names("#cuts", "loop_cuts")
                .expression_attribute_values(":um", n(m.unmeasured))
                .expression_attribute_values(":sw", n(m.switched))
                .expression_attribute_values(":cuts", n(m.cuts))
                .expression_attribute_values(":c", n(m.cost))
                .expression_attribute_values(":req", n(m.requests))
                .expression_attribute_values(":in", n(m.input))
                .expression_attribute_values(":out", n(m.output))
                .expression_attribute_values(":up", n(m.unpriced))
                .expression_attribute_values(":app", s(&m.app))
                .expression_attribute_values(":ver", s(&m.version))
                .expression_attribute_values(":model", s(&m.model))
                .expression_attribute_values(":min", n(m.minute))
                .build()?;
            items.push(TransactWriteItem::builder().update(update).build());
        }
        for ((tenant, sk), l) in &b.loops {
            // What an agent has spent repeating itself.
            let update = Update::builder()
                .table_name(aq_store::LOOPS)
                .key("pk", s(tenant))
                .key("sk", s(sk))
                .update_expression(
                    "SET #app = if_not_exists(#app, :app), #ver = if_not_exists(#ver, :ver), \
                     #tool = if_not_exists(#tool, :tool), #rep = if_not_exists(#rep, :rep), \
                     #last = if_not_exists(#last, :ts), #ttl = :ttl, \
                     #first = if_not_exists(#first, :first) ADD #cost :c, #calls :calls, #cuts :cuts",
                )
                .expression_attribute_names("#app", "app")
                .expression_attribute_names("#ver", "version")
                .expression_attribute_names("#tool", "tool")
                .expression_attribute_names("#rep", "repeats")
                .expression_attribute_names("#last", "last_ms")
                .expression_attribute_names("#first", "first_ms")
                .expression_attribute_names("#ttl", "ttl")
                .expression_attribute_names("#cost", "cost_nusd")
                .expression_attribute_names("#calls", "calls")
                .expression_attribute_names("#cuts", "cuts")
                .expression_attribute_values(":app", s(&l.app))
                .expression_attribute_values(":ver", s(&l.version))
                .expression_attribute_values(":tool", s(&l.tool))
                .expression_attribute_values(":rep", n(l.repeats.into()))
                .expression_attribute_values(":ts", n(l.last_ms))
                .expression_attribute_values(":first", n(l.first_ms))
                .expression_attribute_values(":ttl", n(l.last_ms / 1000 + LOOP_KEEP_DAYS * 86_400))
                .expression_attribute_values(":c", n(l.cost))
                .expression_attribute_values(":calls", n(l.calls))
                .expression_attribute_values(":cuts", n(l.cuts))
                .build()?;
            items.push(TransactWriteItem::builder().update(update).build());
        }
        for ((tenant, sk), t) in &b.tests {
            let update = Update::builder()
                .table_name(aq_store::COST_TESTS)
                .key("pk", s(tenant))
                .key("sk", s(sk))
                .update_expression("ADD #spent :c, #done :done, unpriced :u")
                .expression_attribute_names("#spent", "spent_nusd")
                .expression_attribute_names("#done", "finished")
                .expression_attribute_values(":c", n(t.spent))
                .expression_attribute_values(":done", n(t.finished))
                .expression_attribute_values(":u", n(t.unpriced))
                .build()?;
            items.push(TransactWriteItem::builder().update(update).build());
        }
        let result = self.db.transact_write_items().set_transact_items(Some(items)).send().await;
        let applied = match result {
            Ok(_) => {
                let cost: u64 = b.events.iter().map(|(_, cost)| cost.unwrap_or(0)).sum();
                info!(events = b.events.len(), rows = b.minutes.len(), cost_nusd = cost, "events costed");
                Applied::Added
            }
            Err(SdkError::ServiceError(e))
                if matches!(e.err(), TransactWriteItemsError::TransactionCanceledException(c)
                    if c.cancellation_reasons().iter().any(|r| r.code() == Some("ConditionalCheckFailed"))) =>
            {
                Applied::AlreadyCounted
            }
            Err(e) if never(&e) => Applied::Unfit,
            Err(e) => return Err(anyhow::anyhow!(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())),
        };
        if applied == Applied::Added {
            self.raise_loops(b).await?;
        }
        Ok(applied)
    }

    /// Moves each loop to its latest repeat, never back. A separate write,
    /// because DynamoDB cannot keep the larger of two numbers in an update,
    /// and events can arrive out of call order. Safe to repeat.
    async fn raise_loops(&self, b: &Batch<'_>) -> anyhow::Result<()> {
        let n = |v: u64| AttributeValue::N(v.to_string());
        for ((tenant, sk), l) in &b.loops {
            let raised = self
                .db
                .update_item()
                .table_name(aq_store::LOOPS)
                .key("pk", AttributeValue::S(tenant.clone()))
                .key("sk", AttributeValue::S(sk.clone()))
                .update_expression("SET #rep = :rep, #last = :ts, #tool = :tool, #app = :app, #ver = :ver")
                .condition_expression("attribute_exists(pk) AND (#rep < :rep OR (#rep = :rep AND #last < :ts))")
                .expression_attribute_names("#rep", "repeats")
                .expression_attribute_names("#last", "last_ms")
                .expression_attribute_names("#tool", "tool")
                .expression_attribute_names("#app", "app")
                .expression_attribute_names("#ver", "version")
                .expression_attribute_values(":rep", n(l.repeats.into()))
                .expression_attribute_values(":ts", n(l.last_ms))
                .expression_attribute_values(":tool", AttributeValue::S(l.tool.clone()))
                .expression_attribute_values(":app", AttributeValue::S(l.app.clone()))
                .expression_attribute_values(":ver", AttributeValue::S(l.version.clone()))
                .send()
                .await;
            match raised {
                Ok(_) => {}
                Err(SdkError::ServiceError(e)) if e.err().is_conditional_check_failed_exception() => {}
                Err(e) => return Err(anyhow::anyhow!(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())),
            }
        }
        Ok(())
    }
}

/// Whether trying again is pointless: the data itself is refused (for example,
/// a row would grow too large). Busy tables and outages are worth another try.
fn never(e: &SdkError<TransactWriteItemsError>) -> bool {
    let Some(e) = e.as_service_error() else { return false };
    match e {
        TransactWriteItemsError::TransactionCanceledException(c) => {
            let codes: Vec<_> = c.cancellation_reasons().iter().filter_map(|r| r.code()).filter(|c| *c != "None").collect();
            !codes.is_empty() && codes.iter().all(|c| matches!(*c, "ValidationError" | "ItemCollectionSizeLimitExceeded"))
        }
        other => other.meta().code() == Some("ValidationException"),
    }
}

/// CloudWatch embedded metric format: a log line that becomes a metric.
fn print_lag(lag_s: u64) {
    println!(
        "{}",
        serde_json::json!({
            "_aws": {
                "Timestamp": unix_s() * 1000,
                "CloudWatchMetrics": [{
                    "Namespace": "AlphaQHard",
                    "Dimensions": [["Service"]],
                    "Metrics": [{"Name": "StreamLagSeconds", "Unit": "Seconds"}]
                }]
            },
            "Service": "cost",
            "StreamLagSeconds": lag_s
        })
    );
}

/// Stream images use their own attribute type; convert the kinds we store.
fn to_table_item(image: &HashMap<String, StreamValue>) -> HashMap<String, AttributeValue> {
    image
        .iter()
        .filter_map(|(k, v)| {
            let v = match v {
                StreamValue::S(s) => AttributeValue::S(s.clone()),
                StreamValue::N(n) => AttributeValue::N(n.clone()),
                StreamValue::Bool(b) => AttributeValue::Bool(*b),
                _ => return None,
            };
            Some((k.clone(), v))
        })
        .collect()
}
