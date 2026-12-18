//! Reads new usage events from the `usage_events` table's stream, prices
//! them, and adds them to the per-minute totals.
//!
//! Each event is applied exactly once: the event is marked "costed" in the
//! same transaction that adds it to the totals, so re-reading the stream
//! (e.g. after a restart) changes nothing.
//!
//! Only the copy holding the lease reads. It saves how far it got in each
//! shard, so a restart or takeover continues there instead of re-reading a day.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aq_store::lease::{LEASES, Lease};
use aq_types::UsageEvent;
use aws_sdk_dynamodb::error::SdkError;
use aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError;
use aws_sdk_dynamodb::types::{AttributeValue, TransactWriteItem, Update};
use aws_sdk_dynamodbstreams::types::{AttributeValue as StreamValue, OperationType, ShardIteratorType};
use tracing::{debug, info, warn};

use crate::pricing::Prices;

/// Loops are forgotten this long after their last call.
const LOOP_KEEP_DAYS: u64 = 7;

pub struct Consumer {
    pub db: aws_sdk_dynamodb::Client,
    pub streams: aws_sdk_dynamodbstreams::Client,
    pub prices: Arc<Prices>,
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
}

/// What a call cost, or `None` if we cannot know: the provider never reported
/// its tokens, or we have no price for the model.
fn cost_of(prices: &Prices, ev: &UsageEvent) -> Option<u64> {
    if ev.usage_missing { None } else { prices.cost_nusd(&ev.provider, &ev.model, &ev.usage) }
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
        for (id, iterator) in shards.iter_mut() {
            let Some(current) = iterator.clone() else { continue };
            match self.streams.get_records().shard_iterator(current).limit(1000).send().await {
                Ok(out) => {
                    for record in out.records() {
                        if record.event_name() != Some(&OperationType::Insert) {
                            continue;
                        }
                        let Some(image) = record.dynamodb().and_then(|d| d.new_image()) else { continue };
                        let Some(ev) = aq_store::item_to_event(&to_table_item(image)) else {
                            warn!("stream record is not a usage event");
                            continue;
                        };
                        self.apply(&ev).await?;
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
        Ok(lag_s)
    }

    /// Prices one event and adds it to the totals, once.
    pub async fn apply(&self, ev: &UsageEvent) -> anyhow::Result<Applied> {
        let cost = cost_of(&self.prices, ev);
        let n = |v: u64| AttributeValue::N(v.to_string());
        let s = |v: &str| AttributeValue::S(v.to_string());
        let minute = ev.ts_ms / 60_000;

        let mark_event = Update::builder()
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
        let add_to_minute = Update::builder()
            .table_name(aq_store::COST_BY_MINUTE)
            .key("pk", s(&ev.tenant_id))
            .key("sk", s(&format!("MIN#{minute:010}#{}#{}#{}", ev.app, ev.version, ev.model)))
            .update_expression(
                "ADD #cost :c, #req :one, #in :in, #out :out, #unpriced :up, #unmeasured :um \
                 SET #app = :app, #ver = :ver, #model = :model, #minute = :min",
            )
            .expression_attribute_names("#cost", "cost_nusd")
            .expression_attribute_names("#req", "requests")
            .expression_attribute_names("#in", "input_tokens")
            .expression_attribute_names("#out", "output_tokens")
            .expression_attribute_names("#unpriced", "unpriced")
            .expression_attribute_names("#unmeasured", "unmeasured")
            .expression_attribute_names("#app", "app")
            .expression_attribute_names("#ver", "version")
            .expression_attribute_names("#model", "model")
            .expression_attribute_names("#minute", "minute")
            .expression_attribute_values(":c", n(cost.unwrap_or(0)))
            .expression_attribute_values(":one", n(1))
            .expression_attribute_values(":in", n(ev.usage.input_tokens))
            .expression_attribute_values(":out", n(ev.usage.output_tokens))
            .expression_attribute_values(":up", n(u64::from(cost.is_none() && !ev.usage_missing)))
            .expression_attribute_values(":um", n(u64::from(ev.usage_missing)))
            .expression_attribute_values(":app", s(&ev.app))
            .expression_attribute_values(":ver", s(&ev.version))
            .expression_attribute_values(":model", s(&ev.model))
            .expression_attribute_values(":min", n(minute))
            .build()?;

        let mut write = self
            .db
            .transact_write_items()
            .transact_items(TransactWriteItem::builder().update(mark_event).build())
            .transact_items(TransactWriteItem::builder().update(add_to_minute).build());
        if let Some(l) = &ev.loop_info {
            // What an agent has spent repeating itself.
            let update = Update::builder()
                .table_name(aq_store::LOOPS)
                .key("pk", s(&ev.tenant_id))
                .key("sk", s(&format!("LOOP#{}", l.id)))
                .update_expression(
                    "SET #app = :app, #ver = :ver, #tool = :tool, #rep = :rep, #last = :ts, #ttl = :ttl, \
                     #first = if_not_exists(#first, :ts) ADD #cost :c, #calls :calls, #cuts :cuts",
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
                .expression_attribute_values(":app", s(&ev.app))
                .expression_attribute_values(":ver", s(&ev.version))
                .expression_attribute_values(":tool", s(&l.tool))
                .expression_attribute_values(":rep", n(l.repeats.into()))
                .expression_attribute_values(":ts", n(ev.ts_ms))
                .expression_attribute_values(":ttl", n(ev.ts_ms / 1000 + LOOP_KEEP_DAYS * 86_400))
                .expression_attribute_values(":c", n(cost.unwrap_or(0)))
                .expression_attribute_values(":calls", n(u64::from(!l.cut)))
                .expression_attribute_values(":cuts", n(u64::from(l.cut)))
                .build()?;
            write = write.transact_items(TransactWriteItem::builder().update(update).build());
        }
        if let Some(t) = &ev.test {
            let update = Update::builder()
                .table_name(aq_store::COST_TESTS)
                .key("pk", s(&ev.tenant_id))
                .key("sk", s(&format!("TEST#{}", t.id)))
                .update_expression("ADD #spent :c, #done :one")
                .expression_attribute_names("#spent", "spent_nusd")
                .expression_attribute_names("#done", "finished")
                .expression_attribute_values(":c", n(cost.unwrap_or(0)))
                .expression_attribute_values(":one", n(1))
                .build()?;
            write = write.transact_items(TransactWriteItem::builder().update(update).build());
        }
        let result = write.send().await;
        match result {
            Ok(_) => {
                info!(model = %ev.model, cost_nusd = cost.unwrap_or(0), priced = cost.is_some(), "event costed");
                Ok(Applied::Added)
            }
            Err(SdkError::ServiceError(e))
                if matches!(e.err(), TransactWriteItemsError::TransactionCanceledException(c)
                    if c.cancellation_reasons().first().and_then(|r| r.code()) == Some("ConditionalCheckFailed")) =>
            {
                Ok(Applied::AlreadyCounted)
            }
            Err(e) => Err(anyhow::anyhow!(aws_sdk_dynamodb::error::DisplayErrorContext(e).to_string())),
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_usage_is_never_a_cost_of_zero() {
        let prices = Prices::from_json(r#"{"hive": {"m": {"input": 1.0, "output": 1.0}}}"#).unwrap();
        let free = UsageEvent { provider: "hive".into(), model: "m".into(), status: 429, ..Default::default() };
        assert_eq!(cost_of(&prices, &free), Some(0), "a refused call really cost nothing");
        assert_eq!(cost_of(&prices, &UsageEvent { status: 200, usage_missing: true, ..free }), None);
    }
}
