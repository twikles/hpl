//! StatsClient against a wiremock hpl-server (real I/O, real time).

use hpl_lcu::stats_client::{normalize_server_url, StatsClient, StatsSource};
use hpl_shared::{
    Bracket, ChampionStats, Rated, Role, RunePage, Settings, Skill, StatsErrorKind, Tier,
    TierRange, API_KEY_HEADER,
};
use std::sync::{Arc, RwLock};
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

fn rated<T>(value: T) -> Rated<T> {
    Rated {
        value,
        games: 10,
        win_rate: 0.5,
    }
}

fn stats(champion_id: u32, role: Role) -> ChampionStats {
    ChampionStats {
        champion_id,
        role,
        patch: "26.10".into(),
        from_previous_patch: false,
        low_data: false,
        games: 500,
        win_rate: 0.52,
        pick_rate: 0.1,
        ban_rate: 0.05,
        runes: rated(RunePage {
            primary_style_id: 8100,
            sub_style_id: 8200,
            perk_ids: vec![8112, 8139, 8138, 8135, 8226, 8210],
            shard_ids: vec![5008, 5008, 5001],
        }),
        spells: rated([4, 14]),
        start_items: rated(vec![1056, 2003]),
        core_items: rated(vec![6655, 4645, 3089]),
        core_baseline: None,
        core_timings_min: vec![11, 19, 26],
        boots: Some(rated(3020)),
        skill_path: rated(vec![Skill::Q, Skill::W, Skill::E]),
        skill_max_order: [Skill::Q, Skill::W, Skill::E],
        bracket: Bracket::Diamond,
        bracket_max: None,
        rune_variants: vec![],
        core_variants: vec![],
        builds: Vec::new(),
        role_share: vec![],
        versus: None,
    }
}

fn client(url: String, key: &str) -> StatsClient {
    StatsClient::new(Arc::new(RwLock::new(Settings {
        server_url: url,
        access_key: key.to_string(),
        ..Settings::default()
    })))
}

#[tokio::test]
async fn fetches_stats_with_role_query() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .and(query_param("role", "mid"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .expect(1)
        .mount(&server)
        .await;
    let got = client(server.uri(), "")
        .stats(103, Some(Role::Mid), Bracket::Diamond.into())
        .await
        .unwrap();
    assert_eq!(got, stats(103, Role::Mid));
}

#[tokio::test]
async fn sends_the_bracket_as_tier() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .and(query_param("role", "mid"))
        .and(query_param("tier", "GOLD"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .expect(1)
        .mount(&server)
        .await;
    client(server.uri(), "")
        .stats(103, Some(Role::Mid), Bracket::Gold.into())
        .await
        .unwrap();
}

#[tokio::test]
async fn sends_the_upper_bound_as_max() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .mount(&server)
        .await;
    let range = TierRange {
        min: Bracket::Silver,
        max: Some(Tier::Gold),
    };
    client(server.uri(), "")
        .stats(103, Some(Role::Mid), range)
        .await
        .unwrap();
    let reqs = server.received_requests().await.unwrap();
    assert_eq!(reqs[0].url.query(), Some("role=mid&tier=SILVER&max=GOLD"));
}

#[tokio::test]
async fn names_the_opponent_chosen_by_the_player() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .mount(&server)
        .await;
    let client = client(server.uri(), "");
    for (enemies, chosen) in [(vec![238, 99], false), (vec![245], true)] {
        client
            .versus(103, Role::Mid, Bracket::Gold.into(), enemies, chosen)
            .await
            .unwrap();
    }
    let reqs = server.received_requests().await.unwrap();
    assert_eq!(reqs[0].url.query(), Some("role=mid&tier=GOLD&vs=238%2C99"));
    assert_eq!(
        reqs[1].url.query(),
        Some("role=mid&tier=GOLD&vs=245&chosen=1")
    );
}

#[tokio::test]
async fn no_role_means_only_tier_and_trailing_slash_is_ok() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/61"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(61, Role::Mid)))
        .mount(&server)
        .await;
    let got = client(format!("{}/", server.uri()), "")
        .stats(61, None, Bracket::All.into())
        .await
        .unwrap();
    assert_eq!(got.champion_id, 61);
    let reqs = server.received_requests().await.unwrap();
    assert_eq!(reqs.len(), 1);
    assert_eq!(reqs[0].url.query(), Some("tier=ALL"));
}

#[tokio::test]
async fn access_key_header_only_when_set() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .mount(&server)
        .await;

    client(server.uri(), "")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap();
    client(server.uri(), "s3cret")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap();

    let reqs: Vec<Request> = server.received_requests().await.unwrap();
    assert_eq!(reqs.len(), 2);
    assert!(reqs[0].headers.get(API_KEY_HEADER).is_none());
    assert_eq!(
        reqs[1]
            .headers
            .get(API_KEY_HEADER)
            .unwrap()
            .to_str()
            .unwrap(),
        "s3cret"
    );
}

#[tokio::test]
async fn settings_changes_are_picked_up_per_request() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .and(header(API_KEY_HEADER, "new"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .expect(1)
        .mount(&server)
        .await;
    let settings = Arc::new(RwLock::new(Settings {
        server_url: "http://127.0.0.1:9".into(),
        ..Settings::default()
    }));
    let c = StatsClient::new(settings.clone());
    {
        let mut s = settings.write().unwrap();
        s.server_url = server.uri();
        s.access_key = "new".into();
    }
    c.stats(103, None, Bracket::Diamond.into()).await.unwrap();
}

async fn error_for(status: u16, body: &str) -> StatsErrorKind {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(status).set_body_string(body))
        .mount(&server)
        .await;
    client(server.uri(), "")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap_err()
        .0
}

#[tokio::test]
async fn http_errors_map_to_kinds() {
    assert_eq!(
        error_for(404, r#"{"error":"no_data"}"#).await,
        StatsErrorKind::NoData
    );
    assert_eq!(
        error_for(401, r#"{"error":"unauthorized"}"#).await,
        StatsErrorKind::Unauthorized
    );
    assert_eq!(
        error_for(400, r#"{"error":"bad_request"}"#).await,
        StatsErrorKind::Server
    );
    assert_eq!(
        error_for(503, r#"{"error":"unavailable"}"#).await,
        StatsErrorKind::Server
    );
    assert_eq!(error_for(500, "").await, StatsErrorKind::Server);
    assert_eq!(
        error_for(429, r#"{"error":"rate_limited"}"#).await,
        StatsErrorKind::RateLimited
    );
    // A 404 that is not the hpl-server's no_data answer: wrong address
    // (another web service), so a server problem, not missing stats.
    assert_eq!(error_for(404, "Not Found").await, StatsErrorKind::Server);
    assert_eq!(error_for(404, "").await, StatsErrorKind::Server);
    assert_eq!(
        error_for(404, r#"{"error":"not_found"}"#).await,
        StatsErrorKind::Server
    );
    // 200 with a body that is not ChampionStats.
    assert_eq!(error_for(200, "{}").await, StatsErrorKind::Server);
}

#[tokio::test]
async fn closed_port_is_unreachable() {
    // Bind then drop a listener to get a port nobody listens on.
    let port = {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let err = client(format!("http://127.0.0.1:{port}"), "")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap_err();
    assert_eq!(err.0, StatsErrorKind::Unreachable);
}

#[tokio::test]
async fn invalid_url_is_unreachable() {
    let err = client("not a url".into(), "")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap_err();
    assert_eq!(err.0, StatsErrorKind::Unreachable);
}

#[tokio::test]
async fn timeout_is_unreachable() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(stats(103, Role::Mid))
                .set_delay(std::time::Duration::from_secs(2)),
        )
        .mount(&server)
        .await;
    let settings = Arc::new(RwLock::new(Settings {
        server_url: server.uri(),
        ..Settings::default()
    }));
    let c = StatsClient::with_timeouts(
        settings,
        std::time::Duration::from_millis(200),
        std::time::Duration::from_millis(200),
    );
    assert_eq!(
        c.stats(103, None, Bracket::Diamond.into())
            .await
            .unwrap_err()
            .0,
        StatsErrorKind::Unreachable
    );
}

#[test]
fn server_url_normalization() {
    assert_eq!(
        normalize_server_url("192.168.1.20:8787"),
        "http://192.168.1.20:8787"
    );
    assert_eq!(
        normalize_server_url("  http://localhost:8787/ "),
        "http://localhost:8787"
    );
    assert_eq!(
        normalize_server_url("https://hpl.example//"),
        "https://hpl.example"
    );
    assert_eq!(normalize_server_url("HTTP://Box:8787"), "HTTP://Box:8787");
    assert_eq!(
        normalize_server_url("localhost:8787/"),
        "http://localhost:8787"
    );
    assert_eq!(normalize_server_url("   "), "");
    // Over the Internet, the key travels encrypted unless told otherwise.
    assert_eq!(
        normalize_server_url("hpl.example.org/api"),
        "https://hpl.example.org/api"
    );
    for local in ["nas", "nas.local", "192.168.1.20", "hpl.example.org:8787"] {
        assert_eq!(normalize_server_url(local), format!("http://{local}"));
    }
}

#[tokio::test]
async fn address_without_scheme_works() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/stats/103"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stats(103, Role::Mid)))
        .expect(1)
        .mount(&server)
        .await;
    let bare = server.uri().trim_start_matches("http://").to_string();
    let got = client(bare, "")
        .stats(103, None, Bracket::Diamond.into())
        .await
        .unwrap();
    assert_eq!(got.champion_id, 103);
}
