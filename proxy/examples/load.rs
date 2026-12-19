//! Load test: how much time does the proxy itself add?
//!
//! Sends 50 requests a second for 30 s to a fake AI provider that answers
//! after 20 ms, half of them directly and half through the proxy, taking
//! turns, so both see the same conditions. No real AI calls, no cost.
//!
//!   cargo run --release -p proxy --example load

use std::time::{Duration, Instant};

use axum::{Json, Router, routing::post};
use serde_json::{Value, json};

const PER_SECOND: u32 = 50;
const SECONDS: u32 = 30;
/// Target: the proxy adds at most this much to a typical request.
const MAX_ADDED_MS: f64 = 5.0;

async fn serve(router: Router) -> String {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, router).await.unwrap() });
    url
}

fn at(sorted: &[f64], p: f64) -> f64 {
    sorted[((sorted.len() - 1) as f64 * p).round() as usize]
}

#[tokio::main]
async fn main() {
    let provider = serve(Router::new().route(
        "/v1/chat/completions",
        post(|_: Json<Value>| async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Json(json!({"choices": [{"message": {"content": "hi"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 50}}))
        }),
    ))
    .await;
    let platform = serve(
        Router::new()
            .route("/v1/events", post(|_: Json<Value>| async { Json(json!({})) }))
            .route("/v1/rules", axum::routing::get(|| async { Json(json!({"generated_ms": 0, "apps": {}})) })),
    )
    .await;
    let proxy = serve(proxy::build(proxy::Config {
        listen: String::new(),
        upstream_base: format!("{provider}/v1"),
        provider: "hive".into(),
        ingest_url: format!("{platform}/v1/events"),
        api_key: "k".into(),
        tenant_id: "t".into(),
        default_app: "load".into(),
        default_version: "v1".into(),
        flush_interval: Duration::from_secs(2),
        batch_size: 100,
        rules_url: format!("{platform}/v1/rules"),
        rules_interval: Duration::from_secs(2),
        held_url: format!("{platform}/v1/held"),
        max_hold: Duration::from_secs(5),
        proxy_secret: None,
        lambda: false,
        max_waiting: 1000,
    }))
    .await;

    let client = reqwest::Client::new();
    // About 2 kB of prompt, like a short chat.
    let body = json!({"model": "m", "messages": [{"role": "user", "content": "winter ".repeat(300)}]});
    let mut tick = tokio::time::interval(Duration::from_secs(1) / PER_SECOND);
    let mut running = Vec::new();
    for i in 0..PER_SECOND * SECONDS {
        tick.tick().await;
        let through = i % 2 == 1;
        let req = client.post(format!("{}/v1/chat/completions", if through { &proxy } else { &provider })).json(&body);
        running.push(tokio::spawn(async move {
            let t = Instant::now();
            let ok = match req.send().await {
                Ok(r) => r.status().is_success() && r.bytes().await.is_ok(),
                Err(_) => false,
            };
            (through, ok, t.elapsed().as_secs_f64() * 1000.0)
        }));
    }
    let (mut direct, mut proxied, mut failed) = (vec![], vec![], 0);
    for r in running {
        match r.await.unwrap() {
            (_, false, _) => failed += 1,
            (true, _, ms) => proxied.push(ms),
            (false, _, ms) => direct.push(ms),
        }
    }
    direct.sort_by(f64::total_cmp);
    proxied.sort_by(f64::total_cmp);
    println!("{} requests at {PER_SECOND}/s, {failed} failed", PER_SECOND * SECONDS);
    println!("{:>10} {:>10} {:>10} {:>10}", "", "direct ms", "proxy ms", "added ms");
    for (name, p) in [("typical", 0.5), ("p95", 0.95), ("p99", 0.99)] {
        let (d, x) = (at(&direct, p), at(&proxied, p));
        println!("{name:>10} {d:>10.2} {x:>10.2} {:>10.2}", x - d);
    }
    let added = at(&proxied, 0.5) - at(&direct, 0.5);
    assert!(failed == 0, "{failed} requests failed");
    assert!(added < MAX_ADDED_MS, "the proxy adds {added:.2} ms; target is under {MAX_ADDED_MS} ms");
}
