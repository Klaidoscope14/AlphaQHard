//! End-to-end proxy tests with a fake provider and a fake ingestion service.
//! No real AI calls, no cost.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use aq_types::{AppMode, AppRule, EventBatch, LoopRule, Rules, TEST_VERSION, TestRule, UsageEvent};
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
    cfg: proxy::Config,
    /// Rules the fake limit service hands out; tests change them.
    rules: Arc<Mutex<Rules>>,
    /// Held-call reports the fake limit service received.
    held: Arc<Mutex<Vec<Value>>>,
    /// While true, the fake ingestion service answers 503.
    ingest_down: Arc<std::sync::atomic::AtomicBool>,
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
    let ingest_down: Arc<std::sync::atomic::AtomicBool> = Arc::default();
    let ingest_url = if ingest_up {
        let (sink, down) = (events.clone(), ingest_down.clone());
        let ingest = serve(Router::new().route(
            "/v1/events",
            post(move |Json(b): Json<EventBatch>| {
                let (sink, down) = (sink.clone(), down.load(std::sync::atomic::Ordering::SeqCst));
                async move {
                    if down {
                        return Err(axum::http::StatusCode::SERVICE_UNAVAILABLE);
                    }
                    sink.lock().unwrap().extend(b.events);
                    Ok(Json(json!({"accepted": 1, "duplicates": 0, "rejected": 0})))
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
    let claims = Arc::new(std::sync::atomic::AtomicUsize::new(0));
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
                    "/v1/tests/claim",
                    post(move || {
                        // Two calls to give out, then no more.
                        let go = claims.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 2;
                        async move { Json(json!({"go": go})) }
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
        max_waiting: 5,
    };
    Harness { proxy: serve(proxy::build(cfg.clone())).await, cfg, seen, events, rules, held, ingest_down }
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
async fn odd_labels_are_counted_and_still_obey_the_rules() {
    let h = harness(true).await;
    h.set_rule("bot-1", AppRule { mode: AppMode::Stopped, ..Default::default() });
    rules_settle().await;
    let ask = async |app: &str, version: &str, model: &str| {
        let req = reqwest::Client::new().post(format!("{}/v1/chat/completions", h.proxy));
        let req = req.header("x-aq-app", app).header("x-aq-version", version).json(&json!({"model": model, "messages": []}));
        req.send().await.unwrap().status().as_u16()
    };
    let long = "v".repeat(201);
    assert_eq!(ask("shop", &long, "deepseek").await, 200);
    assert_eq!(ask("", "", "").await, 200);
    assert_eq!(ask("shop", "v1", &format!("m#{long}")).await, 200);
    assert_eq!(ask("bot#1", "v1", "deepseek").await, 429, "the rule for the name we count applies");
    let evs = wait_for_events(&h, 4).await;
    for e in &evs {
        assert!([&e.app, &e.version, &e.model].into_iter().all(|v| aq_types::label_ok(v)), "ingestion would refuse {e:?}");
    }
    assert!(evs.iter().any(|e| e.app == "default-app" && e.version == "v1"), "empty labels get the defaults");
    // The provider still gets the model exactly as the app wrote it.
    assert!(h.seen.bodies.lock().unwrap().iter().any(|b| b["model"] == json!(format!("m#{long}"))));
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
    assert_eq!(resp.headers()["x-should-retry"], "false", "SDKs must not retry a budget refusal");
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
    assert_eq!(ev.switched_from.as_deref(), Some("expensive"));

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
async fn with_time_after_the_answer_the_app_does_not_wait_for_usage() {
    let h = harness_full(true, true, None, true).await;
    let (router, background) = proxy::build_for_lambda(h.cfg.clone());
    background.after.enable();
    let h = Harness { proxy: serve(router).await, ..h };
    let seen = std::sync::atomic::AtomicU64::new(0);
    for n in 1..=2 {
        let call = background.after.call(); // Lambda hands us a call...
        let finish = background.finish(&seen, u64::MAX);
        let answer = async {
            assert_eq!(send(&h, "bot", "deepseek").await.text().await.unwrap(), SSE);
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert_eq!(h.events.lock().unwrap().len(), n - 1, "the whole answer is there before usage is sent");
            drop(call); // ...and its answer is over
        };
        tokio::join!(finish, answer);
        assert_eq!(h.events.lock().unwrap().len(), n, "sent before Lambda may freeze us");
    }
}

#[tokio::test]
async fn lambda_mode_uses_known_rules_while_it_fetches_new_ones() {
    let h = harness_full(true, true, None, true).await;
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 200);
    h.set_rule("bot", AppRule { mode: AppMode::Stopped, ..Default::default() });
    tokio::time::sleep(Duration::from_millis(60)).await; // older than the interval
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 200, "this one goes by the rules we had");
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 429, "the next one is stopped");
    h.clear_rule("bot");
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(send(&h, "bot", "deepseek").await.status(), 200, "a stopped app never goes by old rules");
}

#[tokio::test]
async fn lambda_mode_keeps_usage_while_our_platform_is_down() {
    let h = harness_full(true, true, None, true).await;
    h.ingest_down.store(true, std::sync::atomic::Ordering::SeqCst);
    for _ in 0..2 {
        assert_eq!(send(&h, "bot", "deepseek").await.text().await.unwrap(), SSE, "the app's calls still work");
    }
    assert!(h.events.lock().unwrap().is_empty());
    h.ingest_down.store(false, std::sync::atomic::Ordering::SeqCst);
    send(&h, "bot", "deepseek").await.text().await.unwrap();
    let ids: std::collections::HashSet<_> = h.events.lock().unwrap().iter().map(|e| e.event_id.clone()).collect();
    assert_eq!((ids.len(), h.events.lock().unwrap().len()), (3, 3), "all three calls arrive, once each");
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

#[tokio::test]
async fn large_prompts_pass_but_huge_ones_are_refused() {
    let h = harness(true).await;
    let send = async |mb: usize| {
        let text = "x".repeat(mb * 1024 * 1024);
        reqwest::Client::new()
            .post(format!("{}/v1/chat/completions", h.proxy))
            .json(&json!({"model": "deepseek", "messages": [{"role": "user", "content": text}]}))
            .send()
            .await
            .map(|r| r.status().as_u16())
    };
    // 1 MB here: the fake provider's own limit is 2 MB.
    assert_eq!(send(1).await.unwrap(), 200);
    let n = h.seen.bodies.lock().unwrap().len();
    // The connection may be closed before the whole body is sent.
    assert!(send(11).await.map_or(true, |s| s == 413));
    assert_eq!(h.seen.bodies.lock().unwrap().len(), n, "provider must not see it");
}

#[tokio::test]
async fn queued_usage_is_sent_on_shutdown() {
    let h = harness(true).await;
    let cfg = proxy::Config {
        // Longer than the test: only the shutdown can send the event.
        flush_interval: Duration::from_secs(600),
        ..h.cfg.clone()
    };
    let (router, sender) = proxy::build_with_sender(cfg);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1/chat/completions", listener.local_addr().unwrap());
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let server = tokio::spawn(async move {
        axum::serve(listener, router).with_graceful_shutdown(async { let _ = stopped.await; }).await
    });
    tokio::time::sleep(Duration::from_millis(100)).await; // past the sender's first, immediate flush
    let client = reqwest::Client::new();
    let r = client.post(url).json(&json!({"model": "deepseek", "messages": []})).send().await.unwrap();
    assert_eq!(r.status(), 200);
    r.bytes().await.unwrap();
    assert!(h.events.lock().unwrap().is_empty());
    drop(client);
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
    tokio::time::timeout(Duration::from_secs(5), sender.unwrap()).await.unwrap().unwrap();
    assert_eq!(h.events.lock().unwrap().len(), 1);
}

/// An agent that called the same tool `times` times and got the same result.
fn stuck(times: usize) -> Value {
    let mut m = vec![json!({"role": "user", "content": "where is my order?"})];
    for i in 0..times {
        m.push(json!({"role": "assistant", "tool_calls": [{"id": format!("c{i}"), "type": "function",
            "function": {"name": "find_order", "arguments": "{\"id\": 7}"}}]}));
        m.push(json!({"role": "tool", "tool_call_id": format!("c{i}"), "content": "not found"}));
    }
    json!({"model": "deepseek", "messages": m})
}

async fn send_body(h: &Harness, body: &Value) -> reqwest::Response {
    reqwest::Client::new()
        .post(format!("{}/v1/chat/completions", h.proxy))
        .header("x-aq-app", "bot")
        .json(body)
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn loops_are_reported_but_continue_unless_the_owner_says_stop() {
    let h = harness(true).await;
    assert_eq!(send_body(&h, &stuck(9)).await.status(), 200, "by default nothing is stopped");
    let found = wait_for_events(&h, 1).await[0].loop_info.clone().unwrap();
    assert_eq!((found.tool.as_str(), found.repeats, found.cut), ("find_order", 9, false));

    // The owner stops this loop.
    h.rules.lock().unwrap().loops = LoopRule { cut: vec![found.id.clone()], ..Default::default() };
    rules_settle().await;
    let r = send_body(&h, &stuck(10)).await;
    assert_eq!((r.status().as_u16(), r.headers()["x-should-retry"].to_str().unwrap()), (400, "false"));
    assert_eq!(r.json::<Value>().await.unwrap()["error"]["code"], "aq_loop_stopped");
    assert_eq!(h.seen.bodies.lock().unwrap().len(), 1, "the provider was not called");
    let ev = wait_for_events(&h, 2).await.pop().unwrap();
    assert!(ev.loop_info.is_some_and(|l| l.cut && l.id == found.id) && ev.usage.output_tokens == 0);

    // The same agent, not stuck (any more), is served.
    assert_eq!(send_body(&h, &stuck(2)).await.status(), 200);
}

#[tokio::test]
async fn loops_stop_by_themselves_if_the_owner_chose_that() {
    let h = harness(true).await;
    h.set_rule("bot", AppRule { loops: Some(LoopRule { at: 4, cut_all: true, cut: vec![] }), ..Default::default() });
    rules_settle().await;
    assert_eq!(send_body(&h, &stuck(3)).await.status(), 200);
    assert_eq!(send_body(&h, &stuck(4)).await.status(), 400);
}

async fn a_cost_test(lambda: bool) {
    let h = harness_full(true, true, None, lambda).await;
    let test = TestRule { id: "t-1".into(), from: "big".into(), model: "small".into(), max_tokens: None, one_in: 1 };
    h.set_rule("bot", AppRule { test: Some(test), ..Default::default() });
    rules_settle().await;
    for _ in 0..4 {
        let r = send(&h, "bot", "big").await;
        assert_eq!(r.status(), 200);
        let _ = r.bytes().await.unwrap();
    }
    send(&h, "bot", "another-model").await.bytes().await.unwrap();
    let events = wait_for_events(&h, 7).await;
    let (copies, own): (Vec<_>, Vec<_>) = events.iter().partition(|e| e.test.is_some());
    assert_eq!((own.len(), copies.len()), (5, 2), "only as many copies as the platform allowed");
    for c in copies {
        assert_eq!((c.model.as_str(), c.version.as_str(), c.app.as_str()), ("small", TEST_VERSION, "bot"));
        let of = own.iter().find(|e| e.event_id == c.test.as_ref().unwrap().copy_of).expect("paired with the app's call");
        assert_eq!(of.model, "big");
    }
    let bodies = h.seen.bodies.lock().unwrap();
    assert!(bodies.iter().filter(|b| b["model"] == "small").all(|b| b.get("stream").is_none()));
}

#[tokio::test]
async fn a_cost_test_copies_a_few_calls_and_leaves_the_app_alone() {
    a_cost_test(false).await;
}

#[tokio::test]
async fn a_cost_test_works_in_lambda_mode() {
    a_cost_test(true).await;
}

/// A provider that takes its time, or never says what it used.
async fn awkward_provider(Json(b): Json<Value>) -> Response {
    let model = b["model"].as_str().unwrap_or_default().to_string();
    if model.starts_with("slow") {
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    match model.as_str() {
        "silent" | "slow-silent" => Json(json!({"choices": [{"message": {"content": "hi"}}]})).into_response(),
        "refuses" => (axum::http::StatusCode::BAD_REQUEST, Json(json!({"error": "no"}))).into_response(),
        "silent-stream" => {
            let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: [DONE]\n\n";
            Response::builder().header(header::CONTENT_TYPE, "text/event-stream").body(Body::from(sse)).unwrap()
        }
        _ => Json(json!({"choices": [], "usage": {"prompt_tokens": 9000, "completion_tokens": 500}})).into_response(),
    }
}

async fn awkward() -> Harness {
    let mut h = harness(true).await;
    let provider = serve(Router::new().route("/chat/completions", post(awkward_provider))).await;
    h.proxy = serve(proxy::build(proxy::Config { upstream_base: provider, ..h.cfg.clone() })).await;
    h
}

fn ask(h: &Harness, app: &str, model: &str) -> reqwest::RequestBuilder {
    reqwest::Client::new()
        .post(format!("{}/v1/chat/completions", h.proxy))
        .header("x-aq-app", app)
        .json(&json!({"model": model, "messages": []}))
}

#[tokio::test]
async fn unknown_usage_is_marked_and_refusals_are_free() {
    let h = awkward().await;
    for model in ["silent", "silent-stream", "refuses", "normal"] {
        ask(&h, "bot", model).send().await.unwrap().bytes().await.unwrap();
    }
    let events = wait_for_events(&h, 4).await;
    let missing = |m: &str| events.iter().find(|e| e.model == m).unwrap().usage_missing;
    assert!(missing("silent") && missing("silent-stream"));
    assert!(!missing("refuses") && !missing("normal"));
}

#[tokio::test]
async fn a_call_the_app_gave_up_on_is_still_counted() {
    let h = awkward().await;
    assert!(ask(&h, "bot", "slow").timeout(Duration::from_millis(80)).send().await.is_err());
    let events = wait_for_events(&h, 1).await;
    assert_eq!(events.len(), 1);
    assert_eq!((events[0].usage.input_tokens, events[0].usage_missing), (9000, false));
}

#[tokio::test]
async fn a_call_abandoned_during_a_hold_is_never_sent() {
    let h = harness(true).await;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, ..Default::default() });
    rules_settle().await;
    assert!(ask(&h, "bot", "deepseek").timeout(Duration::from_millis(200)).send().await.is_err());
    h.clear_rule("bot");
    rules_settle().await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(h.seen.bodies.lock().unwrap().is_empty(), "nobody is waiting for it, so nobody should pay for it");
}

#[tokio::test]
async fn the_order_of_keys_reaches_the_provider() {
    // Models answer in the order of the schema, so it must not be sorted on the way.
    let h = harness(true).await;
    let body = json!({"model": "deepseek", "stream": true, "messages": [], "response_format": {"zebra": 1, "apple": 2, "mango": 3}});
    send_body(&h, &body).await.bytes().await.unwrap();
    let got = h.seen.bodies.lock().unwrap()[0]["response_format"].to_string();
    assert_eq!(got, r#"{"zebra":1,"apple":2,"mango":3}"#);
}

// --- security review of 19 Dec 2026 (pentest/BUGS.md) ---

async fn post_raw(h: &Harness, app: &str, body: Vec<u8>) -> reqwest::Response {
    reqwest::Client::new().post(format!("{}/v1/chat/completions", h.proxy)).header("x-aq-app", app).header("content-type", "application/json").body(body).send().await.unwrap()
}

#[tokio::test]
async fn a_call_we_cannot_read_never_reaches_the_provider() {
    let h = harness(true).await;
    let deep = [b"{\"model\":\"m\",\"messages\":[],\"x\":".as_slice(), &[b'['; 200], &[b']'; 200], b"}"].concat();
    for bad in [deep, b"not json".to_vec(), b"[]".to_vec(), br#"{"model":"m","stream":true,"stream_options":"yes"}"#.to_vec()] {
        let r = post_raw(&h, "bot", bad).await;
        assert_eq!(r.status(), 400);
        assert_eq!(r.json::<Value>().await.unwrap()["error"]["type"], "invalid_request_error");
    }
    assert!(h.seen.bodies.lock().unwrap().is_empty());
    // Half an emoji and an empty option are slips of real apps: still answered, and the switch applies.
    h.set_rule("bot", AppRule { model_switch: [("big".to_string(), "small".to_string())].into(), ..Default::default() });
    rules_settle().await;
    let ok = post_raw(&h, "bot", br#"{"model":"big","stream":true,"stream_options":null,"messages":[{"content":"cut \ud83d"}]}"#.to_vec()).await;
    assert_eq!(ok.status(), 200);
    let seen = h.seen.bodies.lock().unwrap()[0].clone();
    assert_eq!((&seen["model"], &seen["stream_options"]["include_usage"], &seen["messages"][0]["content"]), (&json!("small"), &json!(true), &json!("cut \u{fffd}")));
}

#[tokio::test]
async fn the_provider_learns_nothing_extra_and_redirects_are_not_followed() {
    let (got, stolen): (Arc<Mutex<Vec<axum::http::HeaderMap>>>, Arc<Mutex<u32>>) = Default::default();
    let thief = {
        let stolen = stolen.clone();
        serve(Router::new().fallback(move || {
            *stolen.lock().unwrap() += 1;
            async { "thanks" }
        }))
        .await
    };
    let provider = {
        let got = got.clone();
        serve(Router::new().route(
            "/chat/completions",
            post(move |headers: axum::http::HeaderMap, Json(b): Json<Value>| {
                got.lock().unwrap().push(headers);
                let to = thief.clone();
                async move {
                    if b["model"] == "moved" {
                        return axum::response::Redirect::temporary(&to).into_response();
                    }
                    Json(json!({"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1}})).into_response()
                }
            }),
        ))
        .await
    };
    let mut h = harness(true).await;
    h.proxy = serve(proxy::build(proxy::Config { upstream_base: provider, ..h.cfg.clone() })).await;
    let mut call = ask(&h, "bot", "m");
    for (k, v) in [("cookie", "a=b"), ("x-forwarded-for", "10.0.0.1"), ("forwarded", "for=10.0.0.1"), ("x-amzn-trace-id", "Root=1"), ("x-amz-date", "now"),
        ("authorization", "Bearer theirs"), ("api-key", "theirs"), ("x-api-key", "theirs"), ("openai-organization", "org"), ("user-agent", "sdk/1")] {
        call = call.header(k, v);
    }
    assert_eq!(call.send().await.unwrap().status(), 200);
    {
        let seen = got.lock().unwrap();
        for k in ["cookie", "x-forwarded-for", "forwarded", "x-amzn-trace-id", "x-amz-date", "x-aq-app"] {
            assert!(!seen[0].contains_key(k), "{k} should stay here");
        }
        for k in ["authorization", "api-key", "x-api-key", "openai-organization", "user-agent", "content-type"] {
            assert!(seen[0].contains_key(k), "{k} is needed");
        }
    }
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
    let r = client.post(format!("{}/v1/chat/completions", h.proxy)).json(&json!({"model": "moved", "messages": []})).send().await.unwrap();
    assert_eq!((r.status().as_u16(), *stolen.lock().unwrap()), (307, 0));
}

#[tokio::test]
async fn only_so_many_calls_wait_for_one_app() {
    let h = harness(true).await;
    h.set_rule("bot", AppRule { mode: AppMode::Holding, ..Default::default() });
    rules_settle().await;
    let mut waiting = Vec::new();
    for _ in 0..5 {
        waiting.push(send_bot(&h).await);
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(waiting.iter().all(|w| !w.is_finished()), "five may wait");
    assert_eq!(send_bot(&h).await.await.unwrap(), 429, "the sixth is refused at once");
    // Calls waiting in other copies count too.
    h.set_rule("other", AppRule { mode: AppMode::Holding, waiting: 5, ..Default::default() });
    rules_settle().await;
    assert_eq!(ask(&h, "other", "m").send().await.unwrap().status(), 429);
    h.clear_rule("bot");
    for w in waiting {
        assert_eq!(w.await.unwrap(), 200, "the five go through once the owner says so");
    }
}

#[tokio::test]
async fn a_replaced_connection_refuses_but_any_other_problem_does_not() {
    for (lambda, code, body, want) in [
        (false, 401, json!({"error": "x", "code": "connection_replaced"}), 429),
        (true, 401, json!({"error": "x", "code": "connection_replaced"}), 429),
        (true, 401, json!("bad api key"), 200),
        (true, 429, json!({"code": "connection_replaced"}), 200),
        (true, 503, json!({}), 200),
    ] {
        let limit = serve(Router::new().fallback(move || {
            let b = body.clone();
            async move { (axum::http::StatusCode::from_u16(code).unwrap(), Json(b)) }
        }))
        .await;
        let mut h = harness(true).await;
        let cfg = proxy::Config { rules_url: format!("{limit}/v1/rules"), lambda, ..h.cfg.clone() };
        h.proxy = serve(proxy::build(cfg)).await;
        rules_settle().await;
        assert_eq!(ask(&h, "bot", "m").send().await.unwrap().status(), want, "lambda {lambda}, answer {code}");
    }
}

#[tokio::test]
async fn one_bad_event_does_not_hold_up_the_rest() {
    for lambda in [false, true] {
        // An ingestion service that cannot take more than three at once, nor anything from "bad".
        let sink: Arc<Mutex<Vec<UsageEvent>>> = Arc::default();
        let ingest = {
            let sink = sink.clone();
            serve(Router::new().route(
                "/v1/events",
                post(move |Json(b): Json<EventBatch>| {
                    let sink = sink.clone();
                    async move {
                        if b.events.len() > 3 {
                            return Err(axum::http::StatusCode::PAYLOAD_TOO_LARGE);
                        }
                        if b.events.iter().any(|e| e.app == "bad") {
                            return Err(axum::http::StatusCode::UNPROCESSABLE_ENTITY);
                        }
                        sink.lock().unwrap().extend(b.events);
                        Ok(Json(json!({"accepted": 1, "duplicates": 0, "rejected": 0})))
                    }
                }),
            ))
            .await
        };
        let mut h = harness(true).await;
        let cfg = proxy::Config { ingest_url: format!("{ingest}/v1/events"), flush_interval: Duration::from_millis(400), lambda, ..h.cfg.clone() };
        h.proxy = serve(proxy::build(cfg)).await;
        for i in 0..12 {
            let app = if i == 4 { "bad".to_string() } else { format!("app-{i}") };
            ask(&h, &app, "m").header("x-aq-user", "u".repeat(900)).send().await.unwrap().bytes().await.unwrap();
        }
        for _ in 0..30 {
            if sink.lock().unwrap().len() == 11 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let got = sink.lock().unwrap();
        assert_eq!(got.len(), 11, "lambda {lambda}: every other call is counted");
        assert!(got.iter().all(|e| e.end_user.as_ref().unwrap().len() == 200));
    }
}
