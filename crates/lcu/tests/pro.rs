//! Pro Builds calls: paths, filters, and a server too old to have them.

use std::sync::{Arc, RwLock};

use hpl_lcu::MetaClient;
use hpl_shared::{ProfileErrorKind, Settings};
use wiremock::matchers::{method, path, query_param, query_param_is_missing};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn client(server: &MockServer) -> MetaClient {
    MetaClient::new(Arc::new(RwLock::new(Settings {
        server_url: server.uri(),
        ..Settings::default()
    })))
}

fn source() -> serde_json::Value {
    serde_json::json!({"name": "Leaguepedia", "url": "u", "license": "CC BY-SA 3.0",
                       "licenseUrl": "l", "fetched": "2026-12-23"})
}

#[tokio::test]
async fn the_two_routes_are_asked_with_their_filters() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/pros/builds/103"))
        .and(query_param("role", "mid"))
        .and(query_param("from", "kr"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(
                serde_json::json!({"championId": 103, "games": [], "source": source()}),
            ),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/pros"))
        .and(query_param_is_missing("from"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"players": [], "source": source()})),
        )
        .expect(1)
        .mount(&server)
        .await;
    let builds = client(&server)
        .pro_builds(103, Some("mid"), Some("kr"))
        .await
        .unwrap();
    assert_eq!(builds.source.name, "Leaguepedia");
    assert!(client(&server).pros().await.unwrap().players.is_empty());
}

#[tokio::test]
async fn a_bad_filter_is_not_sent_and_an_old_server_is_not_found() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    for (champion, role, from) in [(0, None, None), (1, Some("x"), None), (1, None, Some("na"))] {
        let got = client(&server).pro_builds(champion, role, from).await;
        assert_eq!(got.unwrap_err(), ProfileErrorKind::InvalidRiotId);
    }
    assert!(server.received_requests().await.unwrap().is_empty());
    assert_eq!(
        client(&server).pros().await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    assert_eq!(
        client(&server).pro_builds(1, None, None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
}
