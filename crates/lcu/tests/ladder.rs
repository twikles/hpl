//! Ladder call: its own region choice and the pro filter.

use std::sync::{Arc, RwLock};

use hpl_lcu::MetaClient;
use hpl_shared::{LadderResponse, Region, Settings, REGION_HEADER};
use wiremock::matchers::{method, path, query_param, query_param_is_missing};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn client(server: &MockServer, region: Region) -> MetaClient {
    MetaClient::new(Arc::new(RwLock::new(Settings {
        server_url: server.uri(),
        region,
        ..Settings::default()
    })))
}

fn body() -> serde_json::Value {
    serde_json::json!({"queue": "solo", "region": "euw1", "total": 0,
                       "podium": [], "entries": [], "roleFilterAvailable": false})
}

#[tokio::test]
async fn korea_can_be_asked_from_a_euw_setting() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/leaderboard"))
        .and(query_param("region", "kr"))
        .and(query_param("pro", "1"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header(REGION_HEADER, "kr")
                .set_body_json(body()),
        )
        .expect(1)
        .mount(&server)
        .await;
    let got: LadderResponse = client(&server, Region::Euw)
        .leaderboard(Some("solo"), None, Some("kr"), true)
        .await
        .unwrap();
    assert_eq!(got.matched, 0);
}

#[tokio::test]
async fn euw_can_be_asked_from_a_korean_setting() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/leaderboard"))
        .and(query_param("region", "euw"))
        .and(query_param_is_missing("pro"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body()))
        .expect(1)
        .mount(&server)
        .await;
    client(&server, Region::Kr)
        .leaderboard(Some("solo"), None, Some("euw"), false)
        .await
        .unwrap();
}
