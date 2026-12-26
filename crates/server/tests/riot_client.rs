use std::sync::Arc;
use std::time::Duration;

use hpl_server::config::{Config, Limit};
use hpl_server::riot::client::{PlayerApi, RiotApi, RiotClient, RiotError, SeasonApi};
use hpl_server::riot::rate_limiter::RateLimiter;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn cfg() -> Config {
    Config {
        riot_api_key: "k".into(),
        platform: "euw1".into(),
        regional: "europe".into(),
        db_path: ":memory:".into(),
        kr_enabled: false,
        pro_builds_enabled: false,
        pro_candidates: false,
        kr_crawler_enabled: false,
        kr_db_path: ":memory:".into(),
        port: 0,
        bind: [127, 0, 0, 1].into(),
        access_keys: vec![],
        min_games: 100,
        rate_limits: vec![Limit {
            count: 1000,
            seconds: 1,
        }],
        crawler_enabled: false,
        max_pages_per_division: 1,
        match_lookback_days: 14,
        summary_keep_days: 365,
        keep_patches: 2,
        season_start_s: 0,
        season_next_s: None,
        season_max_players: 0,
        season_max_games: 1,
        reports_dir: String::new(),
        open_access: false,
        anon: Default::default(),
        backup_dir: String::new(),
        backup_keep: 0,
        device_gate: Default::default(),
    }
}

fn client(server: &MockServer) -> (RiotClient, Arc<RateLimiter>) {
    let limiter = Arc::new(RateLimiter::new(cfg().rate_limits));
    let c = RiotClient::new(&cfg(), limiter.clone())
        .with_bases(server.uri(), server.uri())
        .with_backoff(Duration::from_millis(5));
    (c, limiter)
}

#[tokio::test]
async fn league_entries_matches_path_query_and_header() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/league-exp/v4/entries/RANKED_SOLO_5x5/DIAMOND/I"))
        .and(query_param("page", "2"))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([
            {"puuid": "p1", "tier": "DIAMOND", "rank": "I", "leaguePoints": 10, "wins": 3}
        ])))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let v = c.league_entries("DIAMOND", "I", 2).await.unwrap();
    assert_eq!(v.len(), 1);
    assert_eq!(v[0].puuid, "p1");
    assert_eq!(v[0].tier, "DIAMOND");
    assert_eq!(v[0].rank, "I");
}

#[tokio::test]
async fn match_ids_matches_path_and_query() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/by-puuid/abc/ids"))
        .and(query_param("queue", "420"))
        .and(query_param("type", "ranked"))
        .and(query_param("startTime", "1700000000"))
        .and(query_param("count", "20"))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(["EUW1_1", "EUW1_2"]))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    assert_eq!(
        c.match_ids("abc", 1_700_000_000).await.unwrap(),
        vec!["EUW1_1", "EUW1_2"]
    );
}

#[tokio::test]
async fn match_and_timeline_paths() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/EUW1_9"))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"m": 1})))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/EUW1_9/timeline"))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"t": 2})))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    assert_eq!(c.get_match("EUW1_9").await.unwrap()["m"], 1);
    assert_eq!(c.timeline("EUW1_9").await.unwrap()["t"], 2);
}

#[tokio::test]
async fn rate_limited_returns_retry_after_and_pauses_limiter() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(429).insert_header("Retry-After", "3"))
        .expect(1)
        .mount(&server)
        .await;
    let (c, limiter) = client(&server);
    let err = c.get_match("EUW1_1").await.unwrap_err();
    match err {
        RiotError::Http {
            status,
            retry_after,
        } => {
            assert_eq!(status, 429);
            assert_eq!(retry_after, Some(Duration::from_secs(3)));
        }
        other => panic!("unexpected {other:?}"),
    }
    // The limiter must now be paused: with the clock frozen, the next acquire
    // only completes once ~3 s of virtual time have elapsed.
    tokio::time::pause();
    let start = tokio::time::Instant::now();
    limiter.acquire().await;
    assert!(start.elapsed() >= Duration::from_millis(2900));
}

#[tokio::test]
async fn service_unavailable_is_retried_twice_then_errors() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(503))
        .expect(3)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let err = c.timeline("EUW1_1").await.unwrap_err();
    assert!(matches!(err, RiotError::Http { status: 503, .. }));
}

#[tokio::test]
async fn service_unavailable_then_success() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(503))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"ok": true})))
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    assert_eq!(c.get_match("x").await.unwrap()["ok"], true);
}

#[tokio::test]
async fn unauthorized_is_not_retried() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(401))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let err = c.get_match("EUW1_1").await.unwrap_err();
    assert!(matches!(
        err,
        RiotError::Http {
            status: 401,
            retry_after: None
        }
    ));
}

#[tokio::test]
async fn rate_limited_without_retry_after_pauses_ten_seconds() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(429))
        .expect(1)
        .mount(&server)
        .await;
    let (c, limiter) = client(&server);
    let err = c.get_match("EUW1_1").await.unwrap_err();
    assert!(matches!(
        err,
        RiotError::Http {
            status: 429,
            retry_after: Some(d)
        } if d == Duration::from_secs(10)
    ));
    tokio::time::pause();
    let start = tokio::time::Instant::now();
    limiter.acquire().await;
    assert!(start.elapsed() >= Duration::from_millis(9900));
}

#[tokio::test]
async fn account_by_riot_id_encodes_the_name() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path(
            "/riot/account/v1/accounts/by-riot-id/Le%20H%C3%A9ros/EUW",
        ))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "puuid": "p1", "gameName": "Le Héros", "tagLine": "EUW"
        })))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let a = c.account_by_riot_id("Le Héros", "EUW").await.unwrap();
    assert_eq!(a.puuid, "p1");
    assert_eq!(a.game_name.as_deref(), Some("Le Héros"));
    assert_eq!(a.tag_line.as_deref(), Some("EUW"));
}

#[tokio::test]
async fn unknown_account_is_http_404() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let err = c.account_by_riot_id("Inconnu", "EUW").await.unwrap_err();
    assert!(matches!(err, RiotError::Http { status: 404, .. }));
}

#[tokio::test]
async fn summoner_ranked_and_recent_ids() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/summoner/v4/summoners/by-puuid/p1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "puuid": "p1", "profileIconId": 29, "summonerLevel": 412, "revisionDate": 1
        })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/league/v4/entries/by-puuid/p1"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!([{
                "queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "II",
                "leaguePoints": 47, "wins": 30, "losses": 25, "puuid": "p1"
            }])),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/by-puuid/p1/ids"))
        .and(query_param("start", "20"))
        .and(query_param("count", "20"))
        .respond_with(ResponseTemplate::new(200).set_body_json(["EUW1_5"]))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/EUW1_5"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"m": 5})))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let s = c.summoner_by_puuid("p1").await.unwrap();
    assert_eq!((s.profile_icon_id, s.summoner_level), (29, 412));
    let r = c.ranked_by_puuid("p1").await.unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].queue_type, "RANKED_SOLO_5x5");
    assert_eq!((r[0].tier.as_str(), r[0].rank.as_str()), ("GOLD", "II"));
    assert_eq!((r[0].league_points, r[0].wins, r[0].losses), (47, 30, 25));
    assert_eq!(
        c.recent_match_ids("p1", 20, 20, None).await.unwrap(),
        ["EUW1_5"]
    );
    assert_eq!(c.match_by_id("EUW1_5").await.unwrap()["m"], 5);
}

#[tokio::test]
async fn apex_lists_and_account_by_puuid_use_the_league_and_account_routes() {
    use hpl_server::riot::ladder::LadderApi;
    use hpl_shared::{LadderQueue, Tier};
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path(
            "/lol/league/v4/grandmasterleagues/by-queue/RANKED_FLEX_SR",
        ))
        .and(header("X-Riot-Token", "k"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "tier": "GRANDMASTER", "queue": "RANKED_FLEX_SR", "name": "x",
            "entries": [
                {"puuid": "p1", "leaguePoints": 321, "wins": 30, "losses": 20, "rank": "I",
                 "hotStreak": false},
                {"leaguePoints": 5}
            ]
        })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/riot/account/v1/accounts/by-puuid/p1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "puuid": "p1", "gameName": "Nom", "tagLine": "EUW"
        })))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    let l = c
        .apex_list(Tier::Grandmaster, LadderQueue::Flex)
        .await
        .unwrap();
    assert_eq!(l.entries.len(), 2);
    assert_eq!(l.entries[0].puuid.as_deref(), Some("p1"));
    assert_eq!(l.entries[0].league_points, 321);
    assert_eq!(l.entries[1].puuid, None);
    let a = c.account_by_puuid("p1").await.unwrap();
    assert_eq!(a.game_name.as_deref(), Some("Nom"));
    // Not an apex tier: no request (the mocks above expect exactly one each).
    let none = c.apex_list(Tier::Gold, LadderQueue::Solo).await.unwrap();
    assert!(none.entries.is_empty());
}

#[tokio::test]
async fn season_match_ids_are_paged_from_the_start_time_over_every_queue() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/by-puuid/abc/ids"))
        .and(query_param("startTime", "1767830400"))
        .and(query_param("start", "200"))
        .and(query_param("count", "100"))
        .respond_with(ResponseTemplate::new(200).set_body_json(["EUW1_1"]))
        .expect(1)
        .mount(&server)
        .await;
    let (c, _) = client(&server);
    assert_eq!(
        c.season_match_ids("abc", 1_767_830_400, 200, 100)
            .await
            .unwrap(),
        vec!["EUW1_1"]
    );
    let sent = server.received_requests().await.unwrap();
    assert!(!sent[0].url.query().unwrap().contains("queue"));
}

#[tokio::test]
async fn a_refused_key_is_remembered_until_riot_accepts_it_again() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(403))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([])))
        .mount(&server)
        .await;
    let (c, limiter) = client(&server);
    assert_eq!(limiter.key_refused_since(), None);
    assert!(c.match_ids("p", 0).await.is_err());
    assert!(limiter.key_refused_since().is_some());
    assert!(c.match_ids("p", 0).await.is_err());
    assert!(limiter.key_refused_since().is_some());
    c.match_ids("p", 0).await.unwrap();
    assert_eq!(limiter.key_refused_since(), None);
}

/// The URL of a failed call holds a Riot ID or a puuid: not for the logs.
#[tokio::test]
async fn a_network_error_does_not_name_the_player() {
    let limiter = Arc::new(RateLimiter::new(cfg().rate_limits));
    // Nothing listens on port 1.
    let nowhere = "http://127.0.0.1:1".to_string();
    let c = RiotClient::new(&cfg(), limiter).with_bases(nowhere.clone(), nowhere);
    let e = c
        .account_by_riot_id("Secretname", "TAG1")
        .await
        .unwrap_err();
    let line = hpl_server::error_chain(&e);
    assert!(!line.contains("Secretname"), "{line}");
}
