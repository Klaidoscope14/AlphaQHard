//! End-to-end proxy tests with a fake provider and a fake ingestion service.
//! No real AI calls, no cost.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use aq_types::{EventBatch, UsageEvent};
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
        Json(json!({"choices": [{"message": {"content": "Hello"}}],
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
}

async fn harness(ingest_up: bool) -> Harness {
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
    };
    Harness { proxy: serve(proxy::build(cfg)).await, seen, events }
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
