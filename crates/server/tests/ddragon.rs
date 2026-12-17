use hpl_server::ddragon::{DDragon, ItemKind};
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
