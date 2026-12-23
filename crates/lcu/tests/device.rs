//! Its own binary: the identity is set once for the whole process.

use std::sync::{Arc, RwLock};

use hpl_lcu::MetaClient;
use hpl_shared::{DeviceGate, DeviceState, DeviceStatus, Settings, DEVICE_HEADER};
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
    let _ = std::fs::remove_dir_all(dir);
}
