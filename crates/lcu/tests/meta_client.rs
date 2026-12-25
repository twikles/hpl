//! MetaClient against a wiremock hpl-server (real I/O, real time).

use hpl_lcu::MetaClient;
use hpl_shared::{
    Bracket, HomeResponse, ProfileErrorKind, Role, SeasonImportState, Settings, TierListResponse,
    API_KEY_HEADER,
};
use serde_json::json;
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
        latest_patch: Some("26.11".into()),
        role: None,
        bracket: Bracket::Gold,
        bracket_max: None,
        matches: 12,
        entries: vec![],
        days: None,
        since_ms: None,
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
        c.tierlist(
            Some("mid"),
            Some("DIAMOND"),
            None,
            Some("26.9"),
            false,
            None
        )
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
        c.tierlist(None, Some("NOPE"), None, None, false, None)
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
        role_known: 0,
        pro_available: false,
        matched: 0,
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
        .leaderboard(Some("flex"), None, Some("euw1"), false)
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

#[tokio::test]
async fn live_game_reads_the_game_and_maps_not_in_game_to_not_found() {
    let server = MockServer::start().await;
    let game = serde_json::json!({
        "gameId": 9, "queueId": 420, "gameMode": "CLASSIC", "mapId": 11,
        "startedAtMs": 5, "lengthS": 60, "bans": [], "participants": []
    });
    Mock::given(method("GET"))
        .and(path("/v1/live/p1"))
        .and(header(API_KEY_HEADER, "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&game))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/live/idle"))
        .respond_with(
            ResponseTemplate::new(404).set_body_string(r#"{"error":"not_in_game","message":"x"}"#),
        )
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let g = c.live_game("p1").await.unwrap();
    assert_eq!((g.game_id, g.queue_id), (9, 420));
    assert_eq!(
        c.live_game("idle").await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
}

#[tokio::test]
async fn friend_live_game_asks_for_the_presence_answer() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/live/idle"))
        .and(query_param("presence", "true"))
        .respond_with(
            ResponseTemplate::new(404).set_body_string(r#"{"error":"not_in_game","message":"x"}"#),
        )
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    assert_eq!(
        c.friend_live_game("idle").await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    assert_eq!(
        c.friend_live_game("../x").await.unwrap_err(),
        ProfileErrorKind::InvalidRiotId
    );
}

#[tokio::test]
async fn live_game_refuses_a_puuid_that_could_change_the_path() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    for bad in [
        "..",
        "../v1/stats",
        "a/b",
        "a%2Fb",
        "a?x=1",
        "",
        " ",
        &"a".repeat(101),
    ] {
        assert_eq!(
            c.live_game(bad).await.unwrap_err(),
            ProfileErrorKind::InvalidRiotId,
            "{bad:?}"
        );
        assert_eq!(
            c.live_players(bad).await.unwrap_err(),
            ProfileErrorKind::InvalidRiotId,
            "{bad:?}"
        );
    }
    assert!(
        server.received_requests().await.unwrap().is_empty(),
        "nothing was sent"
    );
}

#[tokio::test]
async fn live_players_reads_the_details() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/live/p1/players"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "gameId": 9, "partial": true,
            "players": [{"puuid": "a", "solo": null, "flex": null,
                         "mastery": {"level": 3, "points": 0}}]
        })))
        .expect(1)
        .mount(&server)
        .await;
    let d = client(&server.uri(), "").live_players("p1").await.unwrap();
    assert!(d.partial);
    assert_eq!(d.players[0].mastery.unwrap().points, 0);
}

fn trend() -> serde_json::Value {
    serde_json::json!({
        "championId": 103, "role": "mid", "bracket": "GOLD", "bracketMax": null,
        "points": [{"patch": "26.9", "games": 50, "winRate": 0.51, "pickRate": 0.04,
                    "banRate": 0.02, "lowData": false}]
    })
}

#[tokio::test]
async fn champion_routes_send_the_id_and_the_filters() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/champion/103/patches"))
        .and(query_param("role", "mid"))
        .and(query_param("tier", "GOLD"))
        .and(header(API_KEY_HEADER, "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(trend()))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/champion/103/matchups"))
        .and(query_param("max", "PLATINUM"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "championId": 103, "role": "mid", "patch": "26.10", "bracket": "GOLD",
            "bracketMax": "PLATINUM", "games": 0, "matchups": []
        })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/champion/103/averages"))
        .and(query_param("role", "mid"))
        .and(header(API_KEY_HEADER, "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "championId": 103, "role": "mid", "patch": "26.10", "bracket": "GOLD",
            "games": 12, "csPerMin": 7.5
        })))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let a = c
        .champion_averages(103, Some("mid"), Some("GOLD"), None)
        .await
        .unwrap();
    assert_eq!((a.games, a.cs_per_min, a.kills), (12, 7.5, 0.0));
    let t = c
        .champion_patches(103, Some("mid"), Some("GOLD"), None)
        .await
        .unwrap();
    assert_eq!(t.points.len(), 1);
    assert!(c
        .champion_matchups(103, None, Some("GOLD"), Some("PLATINUM"), false)
        .await
        .is_ok());
}

#[tokio::test]
async fn champion_stats_reads_the_stats_route_and_no_data_is_not_found() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/999"))
        .respond_with(ResponseTemplate::new(404).set_body_string(r#"{"error":"no_data"}"#))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/champion/999/patches"))
        .respond_with(ResponseTemplate::new(404).set_body_string(r#"{"error":"no_data"}"#))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    assert_eq!(
        c.champion_stats(999, None, None, None, None)
            .await
            .unwrap_err(),
        ProfileErrorKind::NotFound
    );
    assert_eq!(
        c.champion_patches(999, None, None, None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    // A bare 404 (another service at that address) stays a server error.
    server.reset().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    assert_eq!(
        c.champion_stats(999, None, None, None, None)
            .await
            .unwrap_err(),
        ProfileErrorKind::Server
    );
}

#[tokio::test]
async fn champion_filters_are_checked_before_sending() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let bad = ProfileErrorKind::InvalidRiotId;
    assert_eq!(
        c.champion_stats(0, None, None, None, None)
            .await
            .unwrap_err(),
        bad
    );
    assert_eq!(
        c.champion_patches(1, Some("../x"), None, None)
            .await
            .unwrap_err(),
        bad
    );
    assert_eq!(
        c.champion_matchups(1, Some("carry"), None, None, false)
            .await
            .unwrap_err(),
        bad
    );
    assert_eq!(
        c.champion_averages(0, None, None, None).await.unwrap_err(),
        bad
    );
    assert_eq!(
        c.champion_stats(1, None, Some("NOPE"), None, None)
            .await
            .unwrap_err(),
        bad
    );
    assert_eq!(
        c.champion_stats(1, None, None, Some("a&b=c"), None)
            .await
            .unwrap_err(),
        bad
    );
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn season_routes_are_requested_then_read_with_the_key() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/season/abc/import"))
        .and(header(API_KEY_HEADER, "secret"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"state": "listing"})),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/season/abc"))
        .and(query_param("queue", "420"))
        .and(header(API_KEY_HEADER, "secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            serde_json::json!({"puuid": "abc", "games": 3, "import": {"state": "complete"}}),
        ))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "secret");
    let import = c.request_season_import("abc").await.unwrap();
    assert_eq!(import.state, SeasonImportState::Listing);
    let stats = c.season_stats("abc", Some(420)).await.unwrap();
    assert_eq!(
        (stats.games, stats.import.state),
        (3, SeasonImportState::Complete)
    );
}

#[tokio::test]
async fn season_routes_refuse_a_bad_puuid_without_calling() {
    let server = MockServer::start().await;
    let c = client(&server.uri(), "");
    assert_eq!(
        c.request_season_import("../x").await,
        Err(ProfileErrorKind::InvalidRiotId)
    );
    assert_eq!(
        c.season_stats("", None).await,
        Err(ProfileErrorKind::InvalidRiotId)
    );
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn season_import_is_cancelled_with_a_delete() {
    let server = MockServer::start().await;
    Mock::given(method("DELETE"))
        .and(path("/v1/season/abc/import"))
        .and(header(API_KEY_HEADER, "secret"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"state": "not_requested"})),
        )
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "secret");
    let import = c.cancel_season_import("abc").await.unwrap();
    assert_eq!(import.state, SeasonImportState::NotRequested);
    assert_eq!(
        c.cancel_season_import("a/b").await,
        Err(ProfileErrorKind::InvalidRiotId)
    );
}

#[tokio::test]
async fn details_synergies_duo_and_off_meta_reach_their_routes() {
    let server = MockServer::start().await;
    for (route, body) in [
        (
            "/v1/champion/103/details",
            serde_json::json!({
            "championId": 103, "role": "mid", "patch": "26.10", "bracket": "GOLD", "games": 1,
            "perks": [], "shards": [], "spells": [], "skillOrders": [], "boots": [], "startItems": [],
            "itemPairs": [], "itemTriples": [], "itemSlots": [], "byDuration": [], "daily": []}),
        ),
        (
            "/v1/champion/103/synergies",
            serde_json::json!({
            "championId": 103, "role": "mid", "patch": "26.10", "partners": []}),
        ),
        (
            "/v1/duo",
            serde_json::json!({
            "patch": "26.10", "bracket": "GOLD", "first": "mid", "second": "jungle", "pairs": []}),
        ),
        (
            "/v1/tierlist",
            serde_json::json!({
            "patch": "26.10", "bracket": "GOLD", "matches": 0, "entries": []}),
        ),
    ] {
        let mut mock = Mock::given(method("GET")).and(path(route));
        if route == "/v1/tierlist" {
            mock = mock.and(query_param("offmeta", "1"));
        }
        mock.respond_with(ResponseTemplate::new(200).set_body_json(body))
            .expect(1)
            .mount(&server)
            .await;
    }
    let c = client(&server.uri(), "");
    assert_eq!(
        c.champion_details(103, None, Some("GOLD"), None)
            .await
            .unwrap()
            .games,
        1
    );
    assert!(c
        .champion_synergies(103, Some("mid"), None, None)
        .await
        .is_ok());
    assert!(c.duo("mid", "jungle", None, None, None).await.is_ok());
    assert!(c.tierlist(None, None, None, None, true, None).await.is_ok());
    assert_eq!(
        c.duo("mid", "mid", None, None, None).await.unwrap_err(),
        ProfileErrorKind::InvalidRiotId
    );
}

#[tokio::test]
async fn counters_ask_for_the_opponent_role_and_range() {
    let server = MockServer::start().await;
    let body = json!({
        "championId": 14, "role": "top", "bracket": "GOLD", "bracketMax": null,
        "patch": "26.10", "previousPatch": null,
        "duels": [{"championId": 24, "games": 60, "wins": 40,
                   "winRate": 0.6666, "step": "allRanks"}]
    });
    Mock::given(method("GET"))
        .and(path("/v1/champion/14/counters"))
        .and(query_param("role", "top"))
        .and(query_param("tier", "GOLD"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let got = c
        .champion_counters(14, "top", Some("GOLD"), None)
        .await
        .unwrap();
    assert_eq!(got.duels.len(), 1);
    assert_eq!(got.duels[0].champion_id, 24);
}

#[tokio::test]
async fn matchups_ask_to_widen_only_on_demand() {
    let server = MockServer::start().await;
    let body = json!({
        "championId": 1, "role": "mid", "patch": "26.10", "bracket": "GOLD", "games": 0,
        "matchups": [{"opponentId": 2, "games": 60, "winRate": 0.5, "step": "allRanks"}]
    });
    Mock::given(method("GET"))
        .and(path("/v1/champion/1/matchups"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let got = c
        .champion_matchups(1, None, None, None, true)
        .await
        .unwrap();
    assert!(got.matchups[0].step.is_some());
    c.champion_matchups(1, None, None, None, false)
        .await
        .unwrap();
    let queries: Vec<Option<String>> = server
        .received_requests()
        .await
        .unwrap()
        .iter()
        .map(|r| r.url.query().map(str::to_string))
        .collect();
    assert_eq!(queries, [Some("widen=1".to_string()), None]);
}

#[tokio::test]
async fn the_tier_list_of_a_period() {
    let server = MockServer::start().await;
    let answer = TierListResponse {
        days: Some(7),
        since_ms: Some(5),
        ..tierlist()
    };
    Mock::given(method("GET"))
        .and(path("/v1/tierlist"))
        .and(query_param("days", "7"))
        .respond_with(ResponseTemplate::new(200).set_body_json(&answer))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let got = c
        .tierlist(None, None, None, None, false, Some(7))
        .await
        .unwrap();
    assert_eq!(got, answer);
}

#[tokio::test]
async fn champion_souls_path() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/champion/103/souls"))
        .and(query_param("role", "mid"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "championId": 103, "role": "mid", "patch": "16.1", "bracket": "DIAMOND",
            "games": 0, "noSoul": 0, "minGames": 30
        })))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let got = c
        .champion_souls(103, Some("mid"), None, None)
        .await
        .unwrap();
    assert!(got.souls.is_empty() && got.since_ms.is_none());
}

#[tokio::test]
async fn studio_sends_its_filters_and_an_old_server_is_not_found() {
    let server = MockServer::start().await;
    let body = serde_json::json!({"metric": "cs_15", "by": "tier", "role": "mid",
        "bracket": "DIAMOND", "bracketMax": null, "patch": "26.10", "sinceMs": 5,
        "minGames": 30, "unit": "count",
        "rows": [{"championId": null, "tier": "DIAMOND", "games": 40, "value": 101.5,
                  "perMinute": null}]});
    Mock::given(method("GET"))
        .and(path("/v1/studio"))
        .and(query_param("metric", "cs_15"))
        .and(query_param("by", "tier"))
        .and(query_param("role", "mid"))
        .and(query_param("tier", "GOLD"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let out = c
        .studio("cs_15", "tier", Some("mid"), Some("GOLD"), None, None)
        .await
        .unwrap();
    assert_eq!((out.rows.len(), out.since_ms), (1, Some(5)));
    for (metric, by) in [("elo", "tier"), ("kills", "player")] {
        assert_eq!(
            c.studio(metric, by, None, None, None, None)
                .await
                .unwrap_err(),
            ProfileErrorKind::InvalidRiotId,
            "{metric} {by}: nothing sent"
        );
    }
    let old = MockServer::start().await;
    assert_eq!(
        client(&old.uri(), "k")
            .studio("kills", "champion", None, None, None, None)
            .await
            .unwrap_err(),
        ProfileErrorKind::NotFound
    );
}

#[tokio::test]
async fn player_routes_send_the_limit_and_an_old_server_is_not_found() {
    let server = MockServer::start().await;
    let row = serde_json::json!({"rank": 3, "tier": "CHALLENGER", "lp": 900,
        "gameName": null, "tagLine": null, "championId": 103, "games": 12, "wins": 7,
        "playerGames": 20, "share": 0.6, "kda": 3.5, "sinceMs": 5, "mostly": true});
    let body = serde_json::json!({"championId": 103, "minGames": 10, "total": 1,
        "players": [row]});
    Mock::given(method("GET"))
        .and(path("/v1/champion/103/players"))
        .and(query_param("limit", "5"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/otps"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!(
            {"championId": null, "minGames": 10, "total": 0, "players": []})))
        .expect(1)
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let got = c.champion_players(103, Some(5)).await.unwrap();
    assert_eq!((got.total, got.players[0].rank), (1, 3));
    assert!(c.otps(None).await.unwrap().champion_id.is_none());
    assert_eq!(
        c.champion_players(0, None).await.unwrap_err(),
        ProfileErrorKind::InvalidRiotId
    );
    let old = MockServer::start().await;
    let c = client(&old.uri(), "k");
    assert_eq!(
        c.champion_players(103, None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    assert_eq!(c.otps(None).await.unwrap_err(), ProfileErrorKind::NotFound);
}

#[tokio::test]
async fn mode_routes_send_the_queue_and_role_and_an_older_server_is_not_found() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/modes/flex/tierlist"))
        .and(query_param("role", "adc"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "mode": "flex", "patch": "26.10", "role": "adc", "matches": 7,
            "sinceMs": null, "minGames": 100, "champions": []
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/modes/aram/champion/22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "mode": "aram", "patch": "26.10", "championId": 22, "role": null,
            "matches": 3, "sinceMs": 5, "games": 2, "wins": 1, "presence": 0.5,
            "pentas": 0, "lowData": true, "minGames": 100, "minChoiceGames": 30,
            "finalItems": [], "keystones": [], "spells": []
        })))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let list = c.mode_tier_list("flex", Some("adc")).await.unwrap();
    assert_eq!((list.matches, list.role), (7, Some(Role::Adc)));
    let stats = c.mode_champion("aram", 22, None).await.unwrap();
    assert!(stats.low_data);
    for bad in [
        c.mode_tier_list("arena", None).await.map(|_| ()),
        c.mode_tier_list("flex", Some("feeder")).await.map(|_| ()),
        c.mode_champion("aram", 0, None).await.map(|_| ()),
    ] {
        assert_eq!(bad.unwrap_err(), ProfileErrorKind::InvalidRiotId);
    }
    let old = MockServer::start().await;
    let c = client(&old.uri(), "k");
    assert_eq!(
        c.mode_tier_list("aram", None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
    assert_eq!(
        c.mode_champion("flex", 22, None).await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
}

#[tokio::test]
async fn loading_screen_is_read_and_an_older_server_is_not_found() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/live/p1/loading"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "gameId": 7, "queueId": 420, "custom": false, "players": [], "partial": true
        })))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "k");
    let screen = c.loading_screen("p1").await.unwrap();
    assert_eq!((screen.game_id, screen.partial), (7, true));
    assert_eq!(
        c.loading_screen("p2").await.unwrap_err(),
        ProfileErrorKind::NotFound
    );
}

#[tokio::test]
async fn the_tier_list_asks_for_the_s_plus_grade() {
    let server = MockServer::start().await;
    let mut body = tierlist();
    body.entries = Vec::new();
    Mock::given(method("GET"))
        .and(path("/v1/tierlist"))
        .and(query_param("splus", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .expect(1)
        .mount(&server)
        .await;
    client(&server.uri(), "")
        .tierlist(None, None, None, None, false, None)
        .await
        .unwrap();
}

/// A server from before `latestPatch` is still understood.
#[test]
fn a_tier_list_without_the_latest_patch_is_read() {
    let mut old = serde_json::to_value(tierlist()).unwrap();
    old.as_object_mut().unwrap().remove("latestPatch");
    let read: TierListResponse = serde_json::from_value(old).unwrap();
    assert_eq!(read.latest_patch, None);
}

#[tokio::test]
async fn champion_stats_asks_the_lane_opponent_only_when_given() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .respond_with(ResponseTemplate::new(404).set_body_string(r#"{"error":"no_data"}"#))
        .mount(&server)
        .await;
    let c = client(&server.uri(), "");
    let _ = c
        .champion_stats(103, Some("mid"), None, None, Some(238))
        .await;
    let _ = c.champion_stats(103, Some("mid"), None, None, None).await;
    let asked = server.received_requests().await.unwrap();
    let queries: Vec<_> = asked.iter().map(|r| r.url.query().unwrap_or("")).collect();
    assert!(queries[0].contains("vs=238"), "{queries:?}");
    assert!(!queries[1].contains("vs="), "{queries:?}");
}
