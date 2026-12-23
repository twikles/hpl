//! What goes on the wire: compressed answers, and nothing when the caller
//! already holds the current one.
//!
//! No answer holds a secret (the access key only travels in a request header),
//! so compressing one that repeats a request parameter gives nothing away.

use std::hash::{DefaultHasher, Hasher};

use axum::body::{to_bytes, Body};
use axum::extract::Request;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tower_http::compression::predicate::SizeAbove;
use tower_http::compression::CompressionLayer;
use tower_http::CompressionLevel;

/// Smaller answers are sent as they are: the gain would not pay for the work.
const COMPRESS_ABOVE: u16 = 1024;
/// Brotli's own default (11) costs far more CPU for a few percent.
const QUALITY: CompressionLevel = CompressionLevel::Precise(4);
/// Largest answer that gets a tag; every route stays far below.
const TAGGED_AT_MOST: usize = 4 * 1024 * 1024;

pub(super) fn compression() -> CompressionLayer<SizeAbove> {
    CompressionLayer::new()
        .quality(QUALITY)
        .compress_when(SizeAbove::new(COMPRESS_ABOVE))
}

/// Gives each successful GET answer a weak `ETag` of its content, and replies
/// 304 when `If-None-Match` names it. The answer is still computed: this
/// saves the transfer only.
pub(super) async fn etag(req: Request, next: Next) -> Response {
    let get = req.method() == Method::GET;
    let known = req.headers().get(header::IF_NONE_MATCH).cloned();
    let res = next.run(req).await;
    if !get || res.status() != StatusCode::OK {
        return res;
    }
    let (mut parts, body) = res.into_parts();
    let Ok(bytes) = to_bytes(body, TAGGED_AT_MOST).await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let mut hasher = DefaultHasher::new();
    hasher.write(&bytes);
    let opaque = format!("\"{:016x}\"", hasher.finish());
    let Ok(tag) = HeaderValue::from_str(&format!("W/{opaque}")) else {
        return Response::from_parts(parts, Body::from(bytes));
    };
    parts.headers.insert(header::ETAG, tag);
    // Kept by the caller, checked with us each time: an answer changes as
    // games come in, and depends on the access key.
    parts.headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    let same = known
        .as_ref()
        .and_then(|k| k.to_str().ok())
        .is_some_and(|k| {
            k.split(',')
                .map(str::trim)
                .any(|t| t.strip_prefix("W/").unwrap_or(t) == opaque)
        });
    if same {
        parts.status = StatusCode::NOT_MODIFIED;
        parts.headers.remove(header::CONTENT_TYPE);
        parts.headers.remove(header::CONTENT_LENGTH);
        return Response::from_parts(parts, Body::empty());
    }
    Response::from_parts(parts, Body::from(bytes))
}
