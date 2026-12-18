//! Runs the proxy inside AWS Lambda behind a function URL with streaming
//! responses, so answers still arrive word by word.

use axum::Router;
use axum::body::Body;
use lambda_http::tower::ServiceExt;

/// Hands Lambda requests to the same routes the server uses.
pub async fn run(router: Router) -> Result<(), lambda_http::Error> {
    let service = router.map_request(|req: lambda_http::Request| {
        let (parts, body) = req.into_parts();
        let bytes: Vec<u8> = match body {
            lambda_http::Body::Empty => Vec::new(),
            lambda_http::Body::Text(t) => t.into_bytes(),
            lambda_http::Body::Binary(b) => b,
            _ => Vec::new(),
        };
        axum::http::Request::from_parts(parts, Body::from(bytes))
    });
    lambda_http::run_with_streaming_response(service).await
}
