use hpl_server::ddragon::{DDragon, ItemKind};
use std::sync::Arc;
use std::time::Duration;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

async fn mock(server: &MockServer) {
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(["26.10.1", "26.9.1"]))
        .mount(server)
        .await;
    let items: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/items.json")).unwrap();
    Mock::given(method("GET"))
        .and(path("/cdn/26.10.1/data/fr_FR/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(items))
        .mount(server)
        .await;
}

#[tokio::test]
async fn current_patch_from_versions_json() {
    let server = MockServer::start().await;
    mock(&server).await;
    let d = DDragon::new(Some(server.uri()));
    assert_eq!(d.current_patch().await.unwrap(), "26.10");
}

#[tokio::test]
async fn items_are_fetched_classified_and_cached() {
    let server = MockServer::start().await;
    mock(&server).await;
    let d = DDragon::new(Some(server.uri()));
    let a = d.items().await.unwrap();
    assert_eq!(a[&3020], ItemKind::Boots);
    assert_eq!(a[&6655], ItemKind::Legendary);
    let b = d.items().await.unwrap();
    assert!(std::sync::Arc::ptr_eq(&a, &b));
    let reqs = server.received_requests().await.unwrap();
    assert_eq!(reqs.len(), 2, "versions + item.json fetched once each");
}

#[tokio::test]
async fn http_error_is_an_error() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    let d = DDragon::new(Some(server.uri()));
    assert!(d.current_patch().await.is_err());
}

#[tokio::test]
async fn stalled_response_times_out() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(["26.10.1"])
                .set_delay(Duration::from_secs(5)),
        )
        .mount(&server)
        .await;
    let d = DDragon::with_config(
        Some(server.uri()),
        DDragon::CACHE_TTL,
        Some(Duration::from_millis(200)),
        Some(Duration::from_millis(200)),
    );
    let started = std::time::Instant::now();
    assert!(d.current_patch().await.is_err());
    assert!(started.elapsed() < Duration::from_secs(2));
}

#[test]
fn default_client_has_a_timeout() {
    // The production constructor must not wait forever either.
    assert_eq!(DDragon::REQUEST_TIMEOUT, Duration::from_secs(10));
    assert_eq!(DDragon::CONNECT_TIMEOUT, Duration::from_secs(5));
}

#[tokio::test]
async fn error_after_expiry_serves_stale_values() {
    let server = MockServer::start().await;
    mock(&server).await;
    // TTL zero: every call is past expiry and refetches.
    let d = DDragon::with_config(
        Some(server.uri()),
        Duration::ZERO,
        Some(Duration::from_secs(2)),
        Some(Duration::from_secs(2)),
    );
    assert_eq!(d.current_patch().await.unwrap(), "26.10");
    let a = d.items().await.unwrap();

    server.reset().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    assert_eq!(d.current_patch().await.unwrap(), "26.10");
    let b = d.items().await.unwrap();
    assert!(Arc::ptr_eq(&a, &b), "stale items served");
    assert!(!server.received_requests().await.unwrap().is_empty());
}
