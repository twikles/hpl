//! MetaClient against a wiremock hpl-server (real I/O, real time).

use hpl_lcu::MetaClient;
use hpl_shared::{
    Bracket, HomeResponse, ProfileErrorKind, Settings, TierListResponse, API_KEY_HEADER,
};
use std::sync::{Arc, RwLock};
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn client(url: &str, key: &str) -> MetaClient {
    MetaClient::new(Arc::new(RwLock::new(Settings {
        server_url: url.into(),
        access_key: key.into(),
        ..Settings::default()
    })))
}

fn home() -> HomeResponse {
    serde_json::from_value(serde_json::json!({
        "patch": "26.10", "bracket": "GOLD", "matches": 12, "totalMatches": 40,
        "crawler": {"status": "ok", "lastMatchAt": null},
    }))
    .unwrap()
}

fn tierlist() -> TierListResponse {
    TierListResponse {
        patch: "26.10".into(),
        previous_patch: Some("26.9".into()),
        role: None,
        bracket: Bracket::Gold,
        bracket_max: None,
        matches: 12,
        entries: vec![],
    }
}

#[tokio::test]
async fn home_sends_tier_max_and_the_key() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/home"))
        .and(query_param("tier", "GOLD"))
        .and(query_param("max", "PLATINUM"))
        .and(header(API_KEY_HEADER, "secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(home()))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&format!("{}/", server.uri()), "secret");
    assert_eq!(
        c.home(Some("GOLD"), Some("PLATINUM")).await.unwrap(),
        home()
    );
}

#[tokio::test]
async fn unset_filters_are_left_out_of_the_query() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/home"))
        .respond_with(ResponseTemplate::new(200).set_body_json(home()))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    c.home(None, Some("  ")).await.unwrap();
    let requests = server.received_requests().await.unwrap();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].url.query(), None);
}

#[tokio::test]
async fn tierlist_passes_every_filter() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/tierlist"))
        .and(query_param("role", "mid"))
        .and(query_param("tier", "DIAMOND"))
        .and(query_param("patch", "26.9"))
        .respond_with(ResponseTemplate::new(200).set_body_json(tierlist()))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    assert_eq!(
        c.tierlist(Some("mid"), Some("DIAMOND"), None, Some("26.9"))
            .await
            .unwrap(),
        tierlist()
    );
}

#[tokio::test]
async fn errors_map_to_kinds() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/home"))
        .respond_with(ResponseTemplate::new(401))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/tierlist"))
        .respond_with(ResponseTemplate::new(400).set_body_string(r#"{"error":"bad_request"}"#))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "bad");
    assert_eq!(
        c.home(None, None).await.unwrap_err(),
        ProfileErrorKind::Unauthorized
    );
    // A filter the server rejects is a server-side problem, not a bad Riot ID.
    assert_eq!(
        c.tierlist(None, Some("NOPE"), None, None)
            .await
            .unwrap_err(),
        ProfileErrorKind::Server
    );
    // Nothing listens: unreachable.
    let dead = client("http://127.0.0.1:9", "");
    assert_eq!(
        dead.home(None, None).await.unwrap_err(),
        ProfileErrorKind::Unreachable
    );
}

#[tokio::test]
async fn leaderboard_passes_its_filters_and_reads_the_answer() {
    use hpl_shared::{LadderQueue, LadderResponse};
    let server = MockServer::start().await;
    let body = LadderResponse {
        queue: LadderQueue::Flex,
        region: "euw1".into(),
        updated_at: Some(5),
        total: 0,
        podium: vec![],
        entries: vec![],
        role_filter_available: false,
    };
    Mock::given(method("GET"))
        .and(path("/v1/leaderboard"))
        .and(query_param("queue", "flex"))
        .and(query_param("region", "euw1"))
        .and(header("x-hpl-key", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&body))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let got = c
        .leaderboard(Some("flex"), None, Some("euw1"))
        .await
        .unwrap();
    assert_eq!(got, body);
}

#[tokio::test]
async fn rotation_and_patch_changes_routes() {
    use hpl_shared::{ChampionRotation, PatchChanges};
    let server = MockServer::start().await;
    let rotation = ChampionRotation {
        free_champion_ids: vec![1, 2],
        free_champion_ids_for_new_players: vec![3],
        max_new_player_level: 10,
    };
    let changes = PatchChanges {
        patch: "26.10".into(),
        previous_patch: Some("26.9".into()),
        champions: vec![],
        items: vec![],
    };
    Mock::given(method("GET"))
        .and(path("/v1/rotation"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&rotation))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/patch-changes"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&changes))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    assert_eq!(c.rotation().await.unwrap(), rotation);
    assert_eq!(c.patch_changes().await.unwrap(), changes);
}
