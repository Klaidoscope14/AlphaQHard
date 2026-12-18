//! End-to-end proxy tests with a fake provider and a fake ingestion service.
//! No real AI calls, no cost.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use aq_types::{AppMode, AppRule, EventBatch, Rules, UsageEvent};
use axum::body::Body;
use axum::extract::State;
use axum::http::header;
use axum::response::Response;
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{Value, json};

const SSE: &str = concat!(
    "data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\n\n",
    "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":38,\"completion_tokens\":18,",
    "\"completion_tokens_details\":{\"reasoning_tokens\":13}}}\n\n",
    "data: [DONE]\n\n"
);

/// What the fake provider saw, so tests can check what was forwarded.
#[derive(Default, Clone)]
struct Seen {
    bodies: Arc<Mutex<Vec<Value>>>,
    auth: Arc<Mutex<Vec<String>>>,
    labels_leaked: Arc<Mutex<bool>>,
}

async fn fake_provider(State(seen): State<Seen>, headers: axum::http::HeaderMap, Json(body): Json<Value>) -> Response {
    seen.auth.lock().unwrap().push(
        headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string(),
    );
    if headers.keys().any(|k| k.as_str().starts_with("x-aq-")) {
        *seen.labels_leaked.lock().unwrap() = true;
    }
    let streamed = body["stream"] == json!(true);
    seen.bodies.lock().unwrap().push(body);
    if streamed {
        Response::builder()
            .header(header::CONTENT_TYPE, "text/event-stream")
            .body(Body::from(SSE))
            .unwrap()
    } else {
        Json(json!({"choices": [{"message": {"content": "Hello"}, "finish_reason": "length"}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5}}))
        .into_response()
    }
}

use axum::response::IntoResponse;

async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

struct Harness {
    proxy: String,
    seen: Seen,
    events: Arc<Mutex<Vec<UsageEvent>>>,
    /// Rules the fake limit service hands out; tests change them.
    rules: Arc<Mutex<Rules>>,
    /// Held-call reports the fake limit service received.
    held: Arc<Mutex<Vec<Value>>>,
}

impl Harness {
    fn set_rule(&self, app: &str, rule: AppRule) {
        self.rules.lock().unwrap().apps.insert(app.to_string(), rule);
    }
    fn clear_rule(&self, app: &str) {
        self.rules.lock().unwrap().apps.remove(app);
    }
}

async fn harness(ingest_up: bool) -> Harness {
    harness_opts(ingest_up, true).await
}

async fn harness_opts(ingest_up: bool, limit_up: bool) -> Harness {
    harness_full(ingest_up, limit_up, None, false).await
}

async fn harness_full(ingest_up: bool, limit_up: bool, secret: Option<&str>, lambda: bool) -> Harness {
    let seen = Seen::default();
    let provider = serve(Router::new().route("/chat/completions", post(fake_provider)).with_state(seen.clone())).await;

    let events: Arc<Mutex<Vec<UsageEvent>>> = Arc::default();
    let ingest_url = if ingest_up {
        let sink = events.clone();
        let ingest = serve(Router::new().route(
            "/v1/events",
            post(move |Json(b): Json<EventBatch>| {
                let sink = sink.clone();
                async move {
                    sink.lock().unwrap().extend(b.events);
                    Json(json!({"accepted": 1, "duplicates": 0, "rejected": 0}))
                }
            }),
        ))
        .await;
        format!("{ingest}/v1/events")
    } else {
        // Nothing listens here: ingestion is "down".
        "http://127.0.0.1:9/v1/events".to_string()
    };

    let rules: Arc<Mutex<Rules>> = Arc::default();
    let held: Arc<Mutex<Vec<Value>>> = Arc::default();
    let limit = {
        let rules = rules.clone();
        let reports = held.clone();
        serve(
            Router::new()
                .route(
                    "/v1/rules",
                    axum::routing::get(move || {
                        let r = rules.lock().unwrap().clone();
                        async move { Json(r) }
                    }),
                )
                .route(
                    "/v1/held",
                    post(move |Json(b): Json<Value>| {
                        let reports = reports.clone();
                        async move {
                            reports.lock().unwrap().push(b);
                            Json(json!({"ok": true}))
                        }
                    }),
                ),
        )
        .await
    };

    let cfg = proxy::Config {
        listen: String::new(),
        upstream_base: provider,
        provider: "hive".into(),
        ingest_url,
        api_key: "test-key".into(),
        tenant_id: "t1".into(),
        default_app: "default-app".into(),
        default_version: "v1".into(),
        flush_interval: Duration::from_millis(50),
        batch_size: 100,
        // Nothing listens on port 9: the limit service is "down".
        rules_url: if limit_up { format!("{limit}/v1/rules") } else { "http://127.0.0.1:9/v1/rules".into() },
        rules_interval: Duration::from_millis(30),
        held_url: if limit_up { format!("{limit}/v1/held") } else { "http://127.0.0.1:9/v1/held".into() },
        max_hold: Duration::from_secs(5),
        proxy_secret: secret.map(str::to_string),
        lambda,
    };
    Harness { proxy: serve(proxy::build(cfg)).await, seen, events, rules, held }
}

async fn wait_for_events(h: &Harness, n: usize) -> Vec<UsageEvent> {
    for _ in 0..100 {
        if h.events.lock().unwrap().len() >= n {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    h.events.lock().unwrap().clone()
}

#[tokio::test]
async fn streamed_request_is_passed_through_and_counted() {
    let h = harness(true).await;
    let resp = reqwest::Client::new()
        .post(format!("{}/v1/chat/completions", h.proxy))
        .bearer_auth("customer-hive-key")
        .header("x-aq-app", "support-bot")
        .header("x-aq-version", "v2.3")
        .header("x-aq-user", "user-42")
        .json(&json!({"model": "deepseek", "stream": true, "messages": []}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert!(resp.headers().contains_key("x-aq-overhead-us"));
    // The app gets exactly the provider's bytes.
    assert_eq!(resp.text().await.unwrap(), SSE);

    // The proxy asked for usage and forwarded the app's own key, not our labels.
    let body = h.seen.bodies.lock().unwrap()[0].clone();
    assert_eq!(body["stream_options"]["include_usage"], json!(true));
    assert_eq!(h.seen.auth.lock().unwrap()[0], "Bearer customer-hive-key");
    assert!(!*h.seen.labels_leaked.lock().unwrap());

    let ev = wait_for_events(&h, 1).await.pop().expect("one usage event");
    assert_eq!((ev.app.as_str(), ev.version.as_str(), ev.end_user.as_deref()), ("support-bot", "v2.3", Some("user-42")));
    assert_eq!((ev.tenant_id.as_str(), ev.provider.as_str(), ev.model.as_str()), ("t1", "hive", "deepseek"));
    assert_eq!((ev.usage.input_tokens, ev.usage.output_tokens, ev.usage.reasoning_tokens), (38, 18, 13));
    assert!(ev.streamed);
    assert_eq!(ev.status, 200);
}

#[tokio::test]
async fn plain_request_is_counted_with_default_labels() {
    let h = harness(true).await;
    let resp = reqwest::Client::new()
        .post(format!("{}/chat/completions", h.proxy))
        .json(&json!({"model": "deepseek", "messages": []}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert!(h.seen.bodies.lock().unwrap()[0].get("stream_options").is_none());
    let ev = wait_for_events(&h, 1).await.pop().expect("one usage event");
    assert_eq!((ev.app.as_str(), ev.version.as_str()), ("default-app", "v1"));
    assert_eq!((ev.usage.input_tokens, ev.usage.output_tokens), (10, 5));
    assert!(!ev.streamed);
    assert_eq!(ev.finish_reason.as_deref(), Some("length"));
}

#[tokio::test]
async fn app_still_works_when_our_platform_is_down() {
    let h = harness(false).await;
    for _ in 0..3 {
        let resp = reqwest::Client::new()
            .post(format!("{}/v1/chat/completions", h.proxy))
            .json(&json!({"model": "deepseek", "stream": true, "messages": []}))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), 200);
        assert_eq!(resp.text().await.unwrap(), SSE);
    }
}

#[tokio::test]
async fn proxy_overhead_is_small() {
    let h = harness(true).await;
    let client = reqwest::Client::new();
    let mut overheads: Vec<u64> = Vec::new();
    for _ in 0..200 {
        let resp = client
            .post(format!("{}/v1/chat/completions", h.proxy))
            .json(&json!({"model": "deepseek", "stream": true, "messages": [{"role": "user", "content": "hi"}]}))
            .send()
            .await
            .unwrap();
        overheads.push(resp.headers()["x-aq-overhead-us"].to_str().unwrap().parse().unwrap());
        resp.bytes().await.unwrap();
    }
    overheads.sort_unstable();
    let (p50, p99) = (overheads[100], overheads[197]);
    println!("proxy time before forwarding: p50 {p50} us, p99 {p99} us");
    assert!(p50 < 1_000, "p50 overhead {p50} us should be under 1 ms");
}

async fn send(h: &Harness, app: &str, model: &str) -> reqwest::Response {
    reqwest::Client::new()
        .post(format!("{}/v1/chat/completions", h.proxy))
        .header("x-aq-app", app)
        .json(&json!({"model": model, "stream": true, "messages": []}))
        .send()
        .await
        .unwrap()
}

/// Gives the proxy time to fetch rules changed by a test.
async fn rules_settle() {
    tokio::time::sleep(Duration::from_millis(150)).await;
}

#[tokio::test]
async fn stopped_app_is_refused_without_calling_the_provider() {
    let h = harness(true).await;
    h.set_rule("bot", AppRule { mode: AppMode::Stopped, message: Some("budget reached for bot".into()), ..Default::default() });
    rules_settle().await;
    let resp = send(&h, "bot", "deepseek").await;
    assert_eq!(resp.status(), 429);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["error"]["code"], "aq_budget_reached");
    assert_eq!(body["error"]["message"], "budget reached for bot");
    assert!(h.seen.bodies.lock().unwrap().is_empty(), "provider must not be called");
    // Other apps are unaffected.
    assert_eq!(send(&h, "other-app", "deepseek").await.status(), 200);
    let ev = wait_for_events(&h, 2).await;
    assert!(ev.iter().any(|e| e.app == "bot" && e.status == 429 && e.finish_reason.as_deref() == Some("aq_budget_reached")));
}

#[tokio::test]
async fn held_request_waits_and_goes_through_when_released() {
    let h = harness(true).await;
    let far = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + 60_000;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, hold_until_ms: Some(far), ..Default::default() });
    rules_settle().await;

    let started = std::time::Instant::now();
    let pending = tokio::spawn({
        let url = format!("{}/v1/chat/completions", h.proxy);
        async move {
            reqwest::Client::new()
                .post(url)
                .header("x-aq-app", "bot")
                .json(&json!({"model": "deepseek", "stream": true, "messages": []}))
                .send()
                .await
                .unwrap()
        }
    });
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(!pending.is_finished(), "request should be on hold");
    assert!(h.seen.bodies.lock().unwrap().is_empty());

    h.clear_rule("bot"); // owner chose Continue
    let resp = pending.await.unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.text().await.unwrap(), SSE);
    assert!(started.elapsed() >= Duration::from_millis(400));
}

#[tokio::test]
async fn held_request_is_refused_when_the_owner_stops() {
    let h = harness(true).await;
    let far = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + 60_000;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, hold_until_ms: Some(far), ..Default::default() });
    rules_settle().await;
    let pending = tokio::spawn({
        let url = format!("{}/v1/chat/completions", h.proxy);
        async move {
            reqwest::Client::new()
                .post(url)
                .header("x-aq-app", "bot")
                .json(&json!({"model": "deepseek", "messages": []}))
                .send()
                .await
                .unwrap()
                .status()
        }
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    h.set_rule("bot", AppRule { mode: AppMode::Stopped, ..Default::default() });
    assert_eq!(pending.await.unwrap(), 429);
}

#[tokio::test]
async fn hold_never_exceeds_the_proxy_maximum() {
    let h = harness(true).await; // max_hold = 5 s in the harness
    // A hold with no deadline at all.
    h.set_rule("bot", AppRule { mode: AppMode::Holding, ..Default::default() });
    rules_settle().await;
    let started = std::time::Instant::now();
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 429);
    let waited = started.elapsed();
    assert!(waited >= Duration::from_secs(4) && waited < Duration::from_secs(7), "waited {waited:?}");
}

#[tokio::test]
async fn approved_model_switch_rewrites_the_request() {
    let h = harness(true).await;
    let mut switch = std::collections::BTreeMap::new();
    switch.insert("expensive".to_string(), "cheap".to_string());
    h.set_rule("bot", AppRule { mode: AppMode::Warning, model_switch: switch, ..Default::default() });
    rules_settle().await;

    let resp = send(&h, "bot", "expensive").await;
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers()["x-aq-model-switched"], "expensive -> cheap");
    resp.bytes().await.unwrap();
    assert_eq!(h.seen.bodies.lock().unwrap()[0]["model"], "cheap");
    let ev = wait_for_events(&h, 1).await.pop().unwrap();
    assert_eq!(ev.model, "cheap", "usage is recorded against the model actually used");

    // Requests for other models are untouched.
    send(&h, "bot", "other").await.bytes().await.unwrap();
    assert_eq!(h.seen.bodies.lock().unwrap()[1]["model"], "other");
}

#[tokio::test]
async fn proxy_works_when_the_limit_service_is_down() {
    let h = harness_opts(true, false).await;
    // A rule exists, but the proxy cannot reach the limit service to learn it.
    h.set_rule("bot", AppRule { mode: AppMode::Stopped, ..Default::default() });
    rules_settle().await;
    // Fail-open: with no rules ever fetched, every app is unrestricted.
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 200);
}

#[tokio::test]
async fn public_proxy_needs_the_secret_and_reads_labels_from_the_path() {
    let h = harness_full(true, true, Some("s3cret"), false).await;
    let client = reqwest::Client::new();
    let body = json!({"model": "deepseek", "stream": true, "messages": []});

    // Without the secret, or with a wrong one, the proxy looks like it isn't there.
    for path in ["/v1/chat/completions", "/s/wrong/v1/chat/completions"] {
        let r = client.post(format!("{}{path}", h.proxy)).json(&body).send().await.unwrap();
        assert_eq!(r.status(), 404, "{path}");
    }
    assert!(h.seen.bodies.lock().unwrap().is_empty());

    // The base URL we give apps: /s/<secret>/a/<app>/<version>/v1
    let r = client
        .post(format!("{}/s/s3cret/a/gift-shop-python/v-1a2b3c4/v1/chat/completions", h.proxy))
        .json(&body)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.text().await.unwrap(), SSE);
    let ev = wait_for_events(&h, 1).await.pop().unwrap();
    assert_eq!((ev.app.as_str(), ev.version.as_str()), ("gift-shop-python", "v-1a2b3c4"));
}

#[tokio::test]
async fn lambda_mode_sends_usage_before_the_request_ends() {
    let h = harness_full(true, true, None, true).await;
    let resp = send(&h, "bot", "deepseek").await;
    assert_eq!(resp.text().await.unwrap(), SSE);
    // No background sender in Lambda mode: the event is already delivered.
    let ev = h.events.lock().unwrap().clone();
    assert_eq!(ev.len(), 1, "usage must be sent before the answer finishes");
    assert_eq!(ev[0].usage.input_tokens, 38);
}

#[tokio::test]
async fn lambda_mode_holds_and_releases_with_on_demand_rules() {
    let h = harness_full(true, true, None, true).await;
    let far = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + 60_000;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, hold_until_ms: Some(far), ..Default::default() });
    let pending = tokio::spawn({
        let url = format!("{}/v1/chat/completions", h.proxy);
        async move {
            reqwest::Client::new()
                .post(url)
                .header("x-aq-app", "bot")
                .json(&json!({"model": "deepseek", "messages": []}))
                .send()
                .await
                .unwrap()
                .status()
        }
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!pending.is_finished(), "should be on hold");
    h.clear_rule("bot");
    assert_eq!(pending.await.unwrap(), 200);
}

/// Held-call counts reported for `app`, oldest first.
fn held_counts(h: &Harness, app: &str) -> Vec<u64> {
    h.held.lock().unwrap().iter().filter_map(|r| r["apps"][app].as_u64()).collect()
}

async fn send_bot(h: &Harness) -> tokio::task::JoinHandle<u16> {
    let url = format!("{}/v1/chat/completions", h.proxy);
    tokio::spawn(async move {
        reqwest::Client::new()
            .post(url)
            .header("x-aq-app", "bot")
            .json(&json!({"model": "deepseek", "messages": []}))
            .send()
            .await
            .unwrap()
            .status()
            .as_u16()
    })
}

#[tokio::test]
async fn held_calls_are_counted_and_reported() {
    let h = harness(true).await;
    let far = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + 60_000;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, hold_until_ms: Some(far), ..Default::default() });
    rules_settle().await;

    let a = send_bot(&h).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let first = held_counts(&h, "bot");
    assert_eq!(first.first(), Some(&1), "first held call is reported at once: {first:?}");
    assert!(h.held.lock().unwrap()[0]["instance"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(h.held.lock().unwrap()[0]["tenant"], json!("t1"));

    // A second call while the first is still held.
    let b = send_bot(&h).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!a.is_finished() && !b.is_finished(), "both should be on hold");

    // After the report interval, the next pass reports 2.
    tokio::time::sleep(proxy::held::REPORT_EVERY).await;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, hold_until_ms: Some(far + 1), ..Default::default() }); // wake the waiters
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(held_counts(&h, "bot").contains(&2), "{:?}", held_counts(&h, "bot"));

    h.clear_rule("bot"); // owner chose Continue
    assert_eq!(a.await.unwrap(), 200);
    assert_eq!(b.await.unwrap(), 200);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(held_counts(&h, "bot").last(), Some(&0), "count drops to 0 when the last call leaves");
}

#[tokio::test]
async fn unheld_calls_send_no_held_report() {
    let h = harness(true).await;
    assert_eq!(send_bot(&h).await.await.unwrap(), 200);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(h.held.lock().unwrap().is_empty());
}
