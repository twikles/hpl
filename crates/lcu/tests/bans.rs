//! Ban suggestions: path, filters, and a server too old to have them.

use std::sync::{Arc, RwLock};

use hpl_lcu::MetaClient;
use hpl_shared::{ProfileErrorKind, Role, Settings};
use wiremock::matchers::{method, path, query_param, query_param_is_missing};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn client(server: &MockServer) -> MetaClient {
    MetaClient::new(Arc::new(RwLock::new(Settings {
        server_url: server.uri(),
        ..Settings::default()
    })))
}

#[tokio::test]
async fn the_lanes_and_the_rank_are_sent() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/bans"))
        .and(query_param("roles", "mid,top"))
        .and(query_param("tier", "EMERALD"))
        .and(query_param_is_missing("max"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "patch": "26.10", "roles": ["mid", "top"], "minGames": 50, "entries": [
                {"championId": 157, "games": 60, "winRate": 0.6, "pickRate": 0.2, "gain": 0.02}]
        })))
        .expect(1)
        .mount(&server)
        .await;
    let got = client(&server)
        .bans(&[Role::Mid, Role::Top], Some("EMERALD"), None)
        .await
        .unwrap();
    assert_eq!(got.entries[0].champion_id, 157);
}

#[tokio::test]
async fn no_lane_sends_no_filter_and_an_old_server_is_not_found() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/bans"))
        .and(query_param_is_missing("roles"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    assert_eq!(
        client(&server).bans(&[], None, None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    let bad = client(&server).bans(&[], Some("WOOD"), None).await;
    assert_eq!(bad.unwrap_err(), ProfileErrorKind::InvalidRiotId);
}
