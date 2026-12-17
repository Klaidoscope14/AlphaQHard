//! Reads new usage events from the `usage_events` table's stream, prices
//! them, and adds them to the per-minute totals.
//!
//! Each event is applied exactly once: the event is marked "costed" in the
//! same transaction that adds it to the totals, so re-reading the stream
//! (e.g. after a restart) changes nothing.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use aq_types::UsageEvent;
use aws_sdk_dynamodb::error::SdkError;
use aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError;
use aws_sdk_dynamodb::types::{AttributeValue, TransactWriteItem, Update};
use aws_sdk_dynamodbstreams::types::{AttributeValue as StreamValue, OperationType, ShardIteratorType};
use tracing::{debug, info, warn};

use crate::pricing::Prices;

pub struct Consumer {
    pub db: aws_sdk_dynamodb::Client,
    pub streams: aws_sdk_dynamodbstreams::Client,
    pub prices: Arc<Prices>,
}

/// What happened to one event.
#[derive(Debug, PartialEq, Eq)]
pub enum Applied {
    Added,
    AlreadyCounted,
}

impl Consumer {
    /// Runs forever, polling the stream about once a second.
    pub async fn run(self) {
        // Shard id -> next iterator (None once a closed shard is fully read).
        let mut shards: HashMap<String, Option<String>> = HashMap::new();
        loop {
            if let Err(e) = self.poll(&mut shards).await {
                warn!(error = %e, "stream poll failed; retrying");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            tokio::time::sleep(Duration::from_millis(1000)).await;
        }
    }

    async fn poll(&self, shards: &mut HashMap<String, Option<String>>) -> anyhow::Result<()> {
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
                    let it = self
                        .streams
                        .get_shard_iterator()
                        .stream_arn(&arn)
                        .shard_id(id)
                        .shard_iterator_type(ShardIteratorType::TrimHorizon)
                        .send()
                        .await?
                        .shard_iterator;
                    shards.insert(id.to_string(), it);
                }
            }
            start = desc.last_evaluated_shard_id().map(str::to_string);
            if start.is_none() {
                break;
            }
        }

        let mut lost = Vec::new();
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
        Ok(())
    }

    /// Prices one event and adds it to the totals, once.
    pub async fn apply(&self, ev: &UsageEvent) -> anyhow::Result<Applied> {
        let cost = self.prices.cost_nusd(&ev.provider, &ev.model, &ev.usage);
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
                "ADD #cost :c, #req :one, #in :in, #out :out, #unpriced :up \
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
            .expression_attribute_values(":c", n(cost.unwrap_or(0)))
            .expression_attribute_values(":one", n(1))
            .expression_attribute_values(":in", n(ev.usage.input_tokens))
            .expression_attribute_values(":out", n(ev.usage.output_tokens))
            .expression_attribute_values(":up", n(u64::from(cost.is_none())))
            .expression_attribute_values(":app", s(&ev.app))
            .expression_attribute_values(":ver", s(&ev.version))
            .expression_attribute_values(":model", s(&ev.model))
            .expression_attribute_values(":min", n(minute))
            .build()?;

        let result = self
            .db
            .transact_write_items()
            .transact_items(TransactWriteItem::builder().update(mark_event).build())
            .transact_items(TransactWriteItem::builder().update(add_to_minute).build())
            .send()
            .await;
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
