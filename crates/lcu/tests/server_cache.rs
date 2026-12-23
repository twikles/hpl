//! Compression and `ETag` revalidation towards a wiremock hpl-server.

use hpl_lcu::{MetaClient, ProfileClient};
use hpl_shared::{ProfileErrorKind, Settings};
use std::sync::{Arc, RwLock};
use wiremock::matchers::{header, header_regex, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn settings(url: &str) -> Arc<RwLock<Settings>> {
    Arc::new(RwLock::new(Settings {
        server_url: url.into(),
        ..Settings::default()
    }))
}

fn rotation() -> serde_json::Value {
    serde_json::json!({"freeChampionIds": [1, 2], "freeChampionIdsForNewPlayers": [], "maxNewPlayerLevel": 10})
}

#[tokio::test]
async fn server_requests_accept_compressed_answers() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(header_regex("accept-encoding", "gzip"))
        .and(header_regex("accept-encoding", "br"))
        .respond_with(ResponseTemplate::new(404))
        .expect(2)
        .mount(&server)
        .await;
    let meta = MetaClient::new(settings(&server.uri()));
    let _ = meta.rotation().await;
    let profiles = ProfileClient::new(settings(&server.uri()));
    let _ = profiles.lp("abc").await;
}

/// First answer with a tag, then « not modified » for the same tag.
#[tokio::test]
async fn an_unchanged_answer_is_not_downloaded_again() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/rotation"))
        .and(header("if-none-match", "\"v1\""))
        .respond_with(ResponseTemplate::new(304))
        .expect(1)
        .with_priority(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/rotation"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"v1\"")
                .set_body_json(rotation()),
        )
        .expect(1)
        .with_priority(2)
        .mount(&server)
        .await;
    let meta = MetaClient::new(settings(&server.uri()));
    let first = meta.rotation().await.unwrap();
    assert_eq!(meta.rotation().await.unwrap(), first);
}

/// A refusal is never hidden behind a kept answer.
#[tokio::test]
async fn a_refusal_after_a_kept_answer_is_reported() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"v1\"")
                .set_body_json(rotation()),
        )
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(401))
        .mount(&server)
        .await;
    let meta = MetaClient::new(settings(&server.uri()));
    meta.rotation().await.unwrap();
    assert_eq!(
        meta.rotation().await.unwrap_err(),
        ProfileErrorKind::Unauthorized
    );
}
