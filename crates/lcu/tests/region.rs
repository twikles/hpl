//! The region setting reaches the server, and a server that does not know it
//! is never believed: it would answer with EUW data.

use std::sync::{Arc, RwLock};

use hpl_lcu::{MetaClient, ProfileClient, StatsClient, StatsSource};
use hpl_shared::{
    Bracket, ProfileErrorKind, Region, Settings, StatsErrorKind, TierRange, REGION_HEADER,
};
use wiremock::matchers::{method, query_param, query_param_is_missing};
use wiremock::{Mock, MockServer, ResponseTemplate};

const PUUID: &str = "abc";

fn settings(server: &MockServer, region: Region) -> Arc<RwLock<Settings>> {
    Arc::new(RwLock::new(Settings {
        server_url: server.uri(),
        region,
        ..Settings::default()
    }))
}

fn lp() -> serde_json::Value {
    serde_json::json!({ "puuid": PUUID, "points": [] })
}

/// A server that answers every request with `body`, as an old one would.
async fn old_server(status: u16, body: serde_json::Value) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(status).set_body_json(body))
        .mount(&server)
        .await;
    server
}

#[tokio::test]
async fn euw_requests_are_the_ones_of_before() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(query_param_is_missing("region"))
        .respond_with(ResponseTemplate::new(200).set_body_json(lp()))
        .expect(1)
        .mount(&server)
        .await;
    let client = ProfileClient::new(settings(&server, Region::Euw));
    assert!(client.lp(PUUID).await.is_ok());
}

#[tokio::test]
async fn korea_is_asked_for_on_every_kind_of_route_and_accepted_when_marked() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(query_param("region", "kr"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header(REGION_HEADER, "kr")
                .set_body_json(lp()),
        )
        .mount(&server)
        .await;
    let client = ProfileClient::new(settings(&server, Region::Kr));
    assert!(client.lp(PUUID).await.is_ok());
    // The query already there is kept.
    let history = ProfileClient::new(settings(&server, Region::Kr));
    let _ = history.history(PUUID, 0, 20, None).await;
    let _ = MetaClient::new(settings(&server, Region::Kr))
        .otps(Some(5))
        .await;
    let _ = StatsClient::new(settings(&server, Region::Kr))
        .stats(1, None, TierRange::from(Bracket::Gold))
        .await;
    let asked = server.received_requests().await.unwrap();
    assert_eq!(asked.len(), 4);
    for request in asked {
        let query = request.url.query().unwrap_or_default();
        assert!(query.contains("region=kr"), "{}", request.url);
    }
}

#[tokio::test]
async fn an_answer_without_the_mark_is_refused_for_korea() {
    let server = old_server(200, lp()).await;
    let got = ProfileClient::new(settings(&server, Region::Kr))
        .lp(PUUID)
        .await;
    assert_eq!(got.unwrap_err(), ProfileErrorKind::Server);
    let got = MetaClient::new(settings(&server, Region::Kr))
        .live_game(PUUID)
        .await;
    assert_eq!(got.unwrap_err(), ProfileErrorKind::Server);
    // Nor its « not found »: it was about EUW.
    let server = old_server(404, serde_json::json!({ "error": "not_found" })).await;
    let got = ProfileClient::new(settings(&server, Region::Kr))
        .lp(PUUID)
        .await;
    assert_eq!(got.unwrap_err(), ProfileErrorKind::Server);
    let server = old_server(404, serde_json::json!({ "error": "no_data" })).await;
    let got = StatsClient::new(settings(&server, Region::Kr))
        .stats(1, None, TierRange::from(Bracket::Gold))
        .await;
    assert_eq!(got.unwrap_err().0, StatsErrorKind::Server);
}

#[tokio::test]
async fn refusals_that_come_before_the_region_keep_their_meaning() {
    let server = old_server(401, serde_json::json!({ "error": "unauthorized" })).await;
    let got = ProfileClient::new(settings(&server, Region::Kr))
        .lp(PUUID)
        .await;
    assert_eq!(got.unwrap_err(), ProfileErrorKind::Unauthorized);
}
