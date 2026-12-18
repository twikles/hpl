use std::sync::Arc;
use std::time::Duration;

use hpl_server::config::{Config, Limit};
use hpl_server::riot::client::{RiotApi, RiotClient, RiotError};
use hpl_server::riot::rate_limiter::RateLimiter;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn cfg() -> Config {
    Config {
        riot_api_key: "k".into(),
        platform: "euw1".into(),
        regional: "europe".into(),
        db_path: ":memory:".into(),
        port: 0,
        access_keys: vec![],
        min_games: 100,
        rate_limits: vec![Limit {
            count: 1000,
            seconds: 1,
        }],
        crawler_enabled: false,
        max_pages_per_division: 1,
        match_lookback_days: 14,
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
