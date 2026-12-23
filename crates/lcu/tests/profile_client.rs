//! ProfileClient against a wiremock hpl-server (real I/O, real time).

use hpl_lcu::ProfileClient;
use hpl_shared::{
    HistoryPage, LpHistory, LpPoint, PlayerProfile, ProfileErrorKind, RecentForm, RiotId, Settings,
    API_KEY_HEADER,
};
use std::sync::{Arc, RwLock};
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn client(url: &str, key: &str) -> ProfileClient {
    ProfileClient::new(Arc::new(RwLock::new(Settings {
        server_url: url.into(),
        access_key: key.into(),
        ..Settings::default()
    })))
}

fn profile() -> PlayerProfile {
    PlayerProfile {
        puuid: "p1".into(),
        game_name: "Le Héros".into(),
        tag_line: "EUW".into(),
        summoner_level: 100,
        profile_icon_id: 7,
        solo: None,
        flex: None,
        top_champions: vec![],
        fetched_at_ms: 0,
        recent: RecentForm { games: 0, wins: 0 },
    }
}

#[tokio::test]
async fn profile_encodes_the_riot_id_and_sends_the_key() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/profile/Le%20H%C3%A9ros/EUW"))
        .and(header(API_KEY_HEADER, "secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(profile()))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&format!("{}/", server.uri()), "secret");
    let id = RiotId::parse("Le Héros#EUW").unwrap();
    assert_eq!(c.profile(&id).await.unwrap(), profile());
}

#[tokio::test]
async fn history_and_lp_paths() {
    let server = MockServer::start().await;
    let page = HistoryPage {
        puuid: "p1".into(),
        start: 20,
        matches: vec![],
        has_more: false,
        scores: vec![],
        average: None,
    };
    Mock::given(method("GET"))
        .and(path("/v1/history/p1"))
        .and(query_param("start", "20"))
        .and(query_param("count", "20"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&page))
        .expect(1)
        .mount(&server)
        .await;
    let lp = LpHistory {
        games: vec![],
        puuid: "p1".into(),
        points: vec![LpPoint {
            at: 1,
            tier: "GOLD".into(),
            division: "I".into(),
            lp: 50,
            wins: 1,
            losses: 2,
        }],
    };
    Mock::given(method("GET"))
        .and(path("/v1/lp/p1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&lp))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    assert_eq!(c.history("p1", 20, 20, None).await.unwrap(), page);
    assert_eq!(c.lp("p1").await.unwrap(), lp);
    // The queue filter is passed as `queue=`.
    server.reset().await;
    Mock::given(method("GET"))
        .and(path("/v1/history/p1"))
        .and(query_param("queue", "420"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&page))
        .expect(1)
        .mount(&server)
        .await;
    assert_eq!(c.history("p1", 0, 20, Some(420)).await.unwrap(), page);
}

#[tokio::test]
async fn not_found_and_unreachable() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(serde_json::json!({"error": "not_found", "message": "x"})),
        )
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let id = RiotId::parse("Personne#EUW").unwrap();
    assert_eq!(c.profile(&id).await, Err(ProfileErrorKind::NotFound));
    let c = client("http://127.0.0.1:9", "");
    assert_eq!(c.lp("p1").await, Err(ProfileErrorKind::Unreachable));
    let c = client("", "");
    assert_eq!(c.lp("p1").await, Err(ProfileErrorKind::Unreachable));
}

#[tokio::test]
async fn slow_server_is_a_timeout_not_unreachable() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_delay(std::time::Duration::from_secs(2)))
        .mount(&server)
        .await;
    let c = ProfileClient::with_timeout(
        Arc::new(RwLock::new(Settings {
            server_url: server.uri(),
            ..Settings::default()
        })),
        std::time::Duration::from_millis(200),
    );
    assert_eq!(c.lp("p1").await, Err(ProfileErrorKind::Timeout));
}

#[tokio::test]
async fn riot_outage_is_its_own_kind() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(502)
                .set_body_json(serde_json::json!({"error": "riot_unavailable", "message": "x"})),
        )
        .mount(&server)
        .await;
    assert_eq!(
        client(&server.uri(), "").lp("p1").await,
        Err(ProfileErrorKind::RiotUnavailable)
    );
}

#[tokio::test]
async fn the_detail_of_a_finished_game() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/match/EUW1_1/timeline"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "kills": [[1]], "executions": [0], "items": [[{"atMs": 5, "itemId": 1001}]]
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/match/EUW1_1/ranks"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "currentRank": [{"solo": null, "flex": null}, null]
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/match/EUW1_2/timeline"))
        .respond_with(
            ResponseTemplate::new(404).set_body_json(serde_json::json!({"error": "not_found"})),
        )
        .mount(&server)
        .await;
    let client = ProfileClient::new(Arc::new(RwLock::new(hpl_shared::Settings {
        server_url: server.uri(),
        ..Default::default()
    })));
    let t = client.match_timeline("EUW1_1").await.unwrap();
    assert_eq!((t.items[0][0].item_id, t.items[0][0].sold), (1001, false));
    let r = client.match_ranks("EUW1_1").await.unwrap();
    assert_eq!((r.current_rank.len(), r.partial), (2, false));
    assert!(r.current_rank[0].is_some() && r.current_rank[1].is_none());
    assert_eq!(
        client.match_timeline("EUW1_2").await,
        Err(hpl_shared::ProfileErrorKind::NotFound)
    );
}

#[tokio::test]
async fn met_asks_about_the_players_given_and_an_older_server_is_not_found() {
    let server = MockServer::start().await;
    let found = hpl_shared::MetPlayers {
        players: vec![],
        truncated: false,
    };
    Mock::given(method("GET"))
        .and(path("/v1/met/p1"))
        .and(query_param("with", "a_1,b-2"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&found))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let asked = ["a_1".to_string(), "b-2".to_string()];
    assert_eq!(c.met("p1", &asked).await.unwrap(), found);
    // Anything that is not an identifier never leaves the client.
    let odd = ["a&x=1".to_string()];
    assert_eq!(
        c.met("p1", &odd).await,
        Err(ProfileErrorKind::InvalidRiotId)
    );
    server.reset().await;
    assert_eq!(c.met("p1", &asked).await, Err(ProfileErrorKind::NotFound));
}
