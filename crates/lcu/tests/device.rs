//! Its own binary: the identity is set once for the whole process.

use std::sync::{Arc, RwLock};

use hpl_lcu::{MetaClient, ProfileClient, StatsClient, StatsSource};
use hpl_shared::{Bracket, DeviceGate, DeviceState, DeviceStatus, RiotId, Settings, DEVICE_HEADER};
use wiremock::matchers::{header_exists, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[tokio::test]
async fn the_device_presents_itself_and_asks_where_it_stands() {
    hpl_lcu::ensure_crypto_provider();
    let dir = std::env::temp_dir().join(format!("hpl-device-{}", std::process::id()));
    hpl_lcu::device::init(&dir);
    let server = MockServer::start().await;
    let state = DeviceState {
        gate: DeviceGate::Enforce,
        status: Some(DeviceStatus::Pending),
        code: "abcdef012345".into(),
        admin: false,
    };
    Mock::given(method("GET"))
        .and(path("/v1/device"))
        .and(header_exists(DEVICE_HEADER))
        .respond_with(ResponseTemplate::new(200).set_body_json(&state))
        .expect(1)
        .mount(&server)
        .await;
    let settings = Settings {
        server_url: server.uri(),
        ..Settings::default()
    };
    let client = MetaClient::new(Arc::new(RwLock::new(settings)));
    assert_eq!(client.device().await.unwrap(), state);

    // Sent elsewhere by the server, no client takes the key and the secret along.
    let other = MockServer::start().await;
    let moved = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(302).insert_header("location", other.uri()))
        .expect(3)
        .mount(&moved)
        .await;
    let settings = Arc::new(RwLock::new(Settings {
        server_url: moved.uri(),
        access_key: "secret".into(),
        ..Settings::default()
    }));
    assert!(MetaClient::new(settings.clone()).device().await.is_err());
    let id = RiotId {
        game_name: "a".into(),
        tag_line: "b".into(),
    };
    let profiles = ProfileClient::new(settings.clone());
    assert!(profiles.profile(&id).await.is_err());
    let stats = StatsClient::new(settings);
    assert!(stats.stats(1, None, Bracket::Gold.into()).await.is_err());
    assert!(other.received_requests().await.unwrap().is_empty());

    // Within the same server, a redirect is followed.
    let same = MockServer::start().await;
    Mock::given(path("/v1/device"))
        .respond_with(ResponseTemplate::new(307).insert_header("location", "/new"))
        .mount(&same)
        .await;
    Mock::given(path("/new"))
        .and(header_exists(DEVICE_HEADER))
        .respond_with(ResponseTemplate::new(200).set_body_json(&state))
        .mount(&same)
        .await;
    let settings = Settings {
        server_url: same.uri(),
        ..Settings::default()
    };
    let client = MetaClient::new(Arc::new(RwLock::new(settings)));
    assert_eq!(client.device().await.unwrap(), state);
    let _ = std::fs::remove_dir_all(dir);
}
