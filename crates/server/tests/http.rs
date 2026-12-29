use std::sync::{Arc, RwLock};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use hpl_server::config::Config;
use hpl_server::crawler::crawler::CrawlCounters;
use hpl_server::db::{ProAccount, ProGameRow, ProState, Repo};
use hpl_server::ddragon::DDragon;
use hpl_server::http::{router, router_with, AppDeps, StatsService};
use hpl_server::live::LiveService;
use hpl_server::player::service::PlayerService;
use hpl_server::pros::Roster;
use hpl_server::riot::client::RiotClient;
use hpl_server::riot::rate_limiter::{Priority, RateLimiter};
use hpl_server::rotation::RotationService;
use hpl_server::season::{Season, SeasonSettings};
use hpl_server::types::BuildRow;
use hpl_shared::{CrawlerStatus, ProBuild, Region, Role, Skill, Tier};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use wiremock::matchers::{method, path, path_regex};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn build(patch: &str, champ: u32, role: Role, n: usize) -> BuildRow {
    BuildRow {
        match_id: format!("{patch}-{champ}-{role:?}-{n}"),
        patch: patch.into(),
        champion_id: champ,
        role,
        win: n.is_multiple_of(2),
        primary_style_id: 8100,
        sub_style_id: 8200,
        perk_ids: vec![1, 2, 3, 4, 5, 6],
        shard_ids: vec![7, 8, 9],
        spells: [4, 14],
        start_items: vec![1056],
        core_items: vec![1, 2, 3],
        core_times_min: vec![10, 15, 20],
        boots: Some(3020),
        skill_path: vec![
            Skill::Q,
            Skill::W,
            Skill::E,
            Skill::Q,
            Skill::Q,
            Skill::R,
            Skill::Q,
            Skill::W,
            Skill::Q,
            Skill::W,
            Skill::R,
        ],
        skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
        extra: Default::default(),
    }
}

fn seed(repo: &Repo, patch: &str, champ: u32, role: Role, n: usize) {
    seed_in(repo, patch, Tier::Diamond, champ, role, n);
}

/// `n` games of `tier`, in each of which `champ` is also banned (by the other team).
fn seed_in(repo: &Repo, patch: &str, tier: Tier, champ: u32, role: Role, n: usize) {
    for i in 0..n {
        let mut b = build(patch, champ, role, i);
        b.match_id = format!("{}-{}", tier.as_riot(), b.match_id);
        repo.insert_match(
            &b.match_id,
            patch,
            tier,
            1_700_000_000_000,
            std::slice::from_ref(&b),
            &[champ],
        )
        .unwrap();
    }
}

async fn app_with(
    version: &str,
    access: &[&str],
    min_games: u32,
    seed_fn: impl Fn(&Repo),
) -> Router {
    let server = MockServer::start().await;
    let app = app_on(&server, version, access, min_games, seed_fn).await;
    // The mock server must outlive the router.
    Box::leak(Box::new(server));
    app
}

/// Router whose Data Dragon and Riot API are both `server`.
async fn app_on(
    server: &MockServer,
    version: &str,
    access: &[&str],
    min_games: u32,
    seed_fn: impl Fn(&Repo),
) -> Router {
    app_env(server, version, access, min_games, &[], seed_fn)
        .await
        .0
}

/// Same, with extra environment variables; also hands out the database.
async fn app_env(
    server: &MockServer,
    version: &str,
    access: &[&str],
    min_games: u32,
    extra: &[(&str, &str)],
    seed_fn: impl Fn(&Repo),
) -> (Router, Arc<Repo>) {
    let (deps, db) = deps_env(server, version, access, min_games, extra, seed_fn).await;
    (router(deps), db)
}

async fn deps_env(
    server: &MockServer,
    version: &str,
    access: &[&str],
    min_games: u32,
    extra: &[(&str, &str)],
    seed_fn: impl Fn(&Repo),
) -> (AppDeps, Arc<Repo>) {
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([version])))
        .mount(server)
        .await;
    let repo = Arc::new(Repo::open(":memory:").unwrap());
    seed_fn(&repo);
    let ddragon = Arc::new(DDragon::new(Some(server.uri())));
    let mut env = std::collections::HashMap::new();
    env.insert("RIOT_API_KEY".to_string(), "k".to_string());
    env.insert("ACCESS_KEYS".to_string(), access.join(","));
    env.insert("MIN_GAMES".to_string(), min_games.to_string());
    for (k, v) in extra {
        env.insert(k.to_string(), v.to_string());
    }
    let cfg = Arc::new(Config::from_env_map(&env).unwrap());
    let limiter = Arc::new(RateLimiter::new(cfg.rate_limits.clone()));
    let riot = RiotClient::new(&cfg, limiter.clone())
        .with_bases(server.uri(), server.uri())
        .with_priority(Priority::Interactive);
    let season = Arc::new(Season::new(
        repo.clone(),
        SeasonSettings {
            start_s: cfg.season_start_s,
            next_s: cfg.season_next_s,
            max_players: cfg.season_max_players,
            max_games: cfg.season_max_games,
        },
    ));
    let db = repo.clone();
    let deps = AppDeps {
        health: Default::default(),
        season,
        stats: Arc::new(StatsService::new(repo.clone(), ddragon.clone(), min_games)),
        live: Arc::new(LiveService::new(
            RiotClient::new(&cfg, limiter.clone())
                .with_bases(server.uri(), server.uri())
                .with_priority(Priority::Interactive),
        )),
        players: Arc::new(PlayerService::new(riot, repo.clone())),
        rotation: Arc::new(RotationService::new(
            RiotClient::new(&cfg, limiter.clone()).with_bases(server.uri(), server.uri()),
        )),
        repo,
        ddragon,
        crawler_status: Arc::new(RwLock::new(CrawlerStatus::Ok)),
        crawl_counters: Arc::new(CrawlCounters::default()),
        limiter,
        cfg,
    };
    (deps, db)
}

async fn get(app: &Router, uri: &str, key: Option<&str>) -> (StatusCode, Value) {
    let mut req = Request::builder().uri(uri);
    if let Some(k) = key {
        req = req.header("x-hpl-key", k);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn stats_ok_with_camel_case_shape() {
    let app = app_with("26.10.1", &[], 10, |r| seed(r, "26.10", 103, Role::Mid, 12)).await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["championId"], 103);
    assert_eq!(v["role"], "mid");
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["fromPreviousPatch"], false);
    assert_eq!(v["games"], 12);
    assert!(v["winRate"].is_number());
    assert_eq!(v["runes"]["value"]["primaryStyleId"], 8100);
    assert_eq!(v["skillMaxOrder"], json!(["Q", "W", "E"]));
}

#[tokio::test]
async fn missing_role_uses_most_played() {
    let app = app_with("26.10.1", &[], 1, |r| {
        seed(r, "26.10", 103, Role::Mid, 3);
        let b = build("26.10", 103, Role::Top, 100);
        r.insert_match("top-x", "26.10", Tier::Diamond, 1, &[b], &[])
            .unwrap();
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["role"], "mid");
}

#[tokio::test]
async fn no_rows_is_404_no_data() {
    let app = app_with("26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(v, json!({"error": "no_data"}));
    let (st, v) = get(&app, "/v1/stats/103", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(v, json!({"error": "no_data"}));
}

#[tokio::test]
async fn bad_role_or_id_is_400() {
    let app = app_with("26.10.1", &[], 10, |_| {}).await;
    for uri in ["/v1/stats/103?role=foo", "/v1/stats/abc", "/v1/stats/-1"] {
        let (st, v) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(v, json!({"error": "bad_request"}));
    }
}

#[tokio::test]
async fn falls_back_to_previous_patch() {
    let app = app_with("26.10.1", &[], 100, |r| {
        seed(r, "26.10", 103, Role::Mid, 50);
        seed(r, "26.9", 103, Role::Mid, 300);
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["fromPreviousPatch"], true);
    assert_eq!(v["patch"], "26.9");
    assert_eq!(v["games"], 300);
}

#[tokio::test]
async fn keeps_current_patch_when_previous_has_no_more() {
    let app = app_with("26.10.1", &[], 100, |r| {
        seed(r, "26.10", 103, Role::Mid, 50);
        seed(r, "26.9", 103, Role::Mid, 40);
    })
    .await;
    let (_, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(v["fromPreviousPatch"], false);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["lowData"], true);
}

#[tokio::test]
async fn access_key_enforced_on_v1_only() {
    let app = app_with("26.10.1", &["s"], 10, |r| {
        seed(r, "26.10", 103, Role::Mid, 12)
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(v, json!({"error": "unauthorized"}));
    let (st, _) = get(&app, "/v1/stats/103?role=mid", Some("wrong")).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _) = get(&app, "/v1/stats/103?role=mid", Some("s")).await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, v) = get(&app, "/health", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v, json!({"ok": true}));
}

#[tokio::test]
async fn health_is_open_without_keys_configured() {
    let app = app_with("26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/health", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v, json!({"ok": true}));
}

#[tokio::test]
async fn a_server_without_keys_has_a_pace_too() {
    let server = MockServer::start().await;
    let env = [("ANON_SOURCE_PER_MINUTE", "3")];
    let (app, _) = app_env(&server, "26.10.1", &[], 10, &env, |_| {}).await;
    for _ in 0..3 {
        assert_eq!(get(&app, "/v1/meta", None).await.0, StatusCode::OK);
    }
    let (st, v) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(v["error"], "rate_limited");
    assert_eq!(get(&app, "/health", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn each_key_has_its_own_generous_pace() {
    let app = app_with("26.10.1", &["un", "deux"], 10, |_| {}).await;
    for _ in 0..1200 {
        let (st, _) = get(&app, "/v1/season/x/import", Some("un")).await;
        assert_eq!(st, StatusCode::OK);
    }
    let (st, v) = get(&app, "/v1/season/x/import", Some("un")).await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(v["error"], "rate_limited");
    let (st, _) = get(&app, "/v1/season/x/import", Some("deux")).await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn meta_reports_patch_matches_and_crawler() {
    let app = app_with("26.10.1", &[], 10, |r| seed(r, "26.10", 103, Role::Mid, 4)).await;
    let (st, v) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["region"], "euw1");
    assert_eq!(v["totalMatches"], 4);
    assert_eq!(v["crawler"]["status"], "ok");
    assert_eq!(v["crawler"]["lastMatchAt"], "2023-11-14T22:13:20Z");
    // Measured throughput: seeded games are years old, nothing was called yet.
    assert_eq!(v["crawler"]["matchesStored24h"], 0);
    assert_eq!(v["crawler"]["callsLastHour"]["crawler"], 0);
    assert_eq!(v["crawler"]["callsLastHour"]["players"], 0);
    assert_eq!(v["crawler"]["pendingPlayers"], json!([]));
    assert_eq!(v["crawler"]["playersCrawled"], 0);
}

#[tokio::test]
async fn empty_current_patch_makes_stats_unavailable_but_meta_answers() {
    let app = app_with("", &[], 10, |r| seed(r, "26.10", 103, Role::Mid, 12)).await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(v, json!({"error": "unavailable"}));
    let (st, v) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["totalMatches"], 12);
}

/// 1 iron, 2 silver, 3 gold, 4 platinum, 5 master games of Ahri mid on 26.10.
fn ladder(r: &Repo) {
    for (tier, n) in [
        (Tier::Iron, 1),
        (Tier::Silver, 2),
        (Tier::Gold, 3),
        (Tier::Platinum, 4),
        (Tier::Master, 5),
    ] {
        seed_in(r, "26.10", tier, 103, Role::Mid, n);
    }
}

#[tokio::test]
async fn tier_param_selects_the_bracket_and_above() {
    let app = app_with("26.10.1", &[], 1, ladder).await;
    for (tier, games) in [
        ("ALL", 15),
        ("SILVER", 14),
        ("GOLD", 12),
        ("gold", 12),
        ("PLATINUM", 9),
        ("EMERALD", 5),
        ("DIAMOND", 5),
        ("MASTER", 5),
    ] {
        let (st, v) = get(&app, &format!("/v1/stats/103?role=mid&tier={tier}"), None).await;
        assert_eq!(st, StatusCode::OK, "{tier}");
        assert_eq!(v["games"], games, "{tier}");
        assert_eq!(v["bracket"], tier.to_uppercase(), "{tier}");
        // Pick and ban rates are relative to the filtered pool.
        assert_eq!(v["pickRate"], 1.0, "{tier}");
        assert_eq!(v["banRate"], 1.0, "{tier}");
    }
}

#[tokio::test]
async fn max_param_bounds_the_bracket() {
    let app = app_with("26.10.1", &[], 1, ladder).await;
    for (q, games, max) in [
        ("tier=SILVER&max=GOLD", 5, json!("GOLD")),
        ("tier=SILVER&max=gold", 5, json!("GOLD")),
        ("tier=ALL&max=SILVER", 3, json!("SILVER")),
        ("tier=GOLD&max=GOLD", 3, json!("GOLD")),
        ("tier=EMERALD&max=DIAMOND", 0, json!("DIAMOND")),
        ("tier=MASTER&max=CHALLENGER", 5, json!("CHALLENGER")),
        // Backward compatible: no `max`, no upper bound.
        ("tier=SILVER", 14, json!(null)),
    ] {
        let (st, v) = get(&app, &format!("/v1/stats/103?role=mid&{q}"), None).await;
        if games == 0 {
            assert_eq!(st, StatusCode::NOT_FOUND, "{q}");
            continue;
        }
        assert_eq!(st, StatusCode::OK, "{q}");
        assert_eq!(v["games"], games, "{q}");
        assert_eq!(v["bracketMax"], max, "{q}");
        assert_eq!(v["pickRate"], 1.0, "{q}");
    }
    // The cache keeps bounded and unbounded apart.
    let (_, v) = get(&app, "/v1/stats/103?role=mid&tier=SILVER", None).await;
    assert_eq!(v["games"], 14);
    for uri in [
        "/v1/stats/103?tier=GOLD&max=SILVER",
        "/v1/stats/103?tier=GOLD&max=",
        "/v1/stats/103?tier=GOLD&max=or",
    ] {
        let (st, _) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{uri}");
    }
}

#[tokio::test]
async fn missing_tier_means_diamond() {
    let app = app_with("26.10.1", &[], 1, ladder).await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["games"], 5);
    assert_eq!(v["bracket"], "DIAMOND");
    // Only iron games: nothing for the default bracket.
    let app = app_with("26.10.1", &[], 1, |r| {
        seed_in(r, "26.10", Tier::Iron, 103, Role::Mid, 3)
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(v, json!({"error": "no_data"}));
    let (st, v) = get(&app, "/v1/stats/103?tier=ALL", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["games"], 3);
}

#[tokio::test]
async fn invalid_tier_is_400() {
    let app = app_with("26.10.1", &[], 1, ladder).await;
    for uri in [
        "/v1/stats/103?tier=IRON",
        "/v1/stats/103?tier=GRANDMASTER",
        "/v1/stats/103?tier=",
        "/v1/stats/103?role=mid&tier=diamant",
    ] {
        let (st, v) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(v, json!({"error": "bad_request"}));
    }
}

#[tokio::test]
async fn low_data_and_previous_patch_use_the_filtered_pool() {
    let app = app_with("26.10.1", &[], 10, |r| {
        // 26.10: 12 gold games, 4 master. 26.9: 30 master games.
        seed_in(r, "26.10", Tier::Gold, 103, Role::Mid, 12);
        seed_in(r, "26.10", Tier::Master, 103, Role::Mid, 4);
        seed_in(r, "26.9", Tier::Master, 103, Role::Mid, 30);
    })
    .await;
    let (_, v) = get(&app, "/v1/stats/103?role=mid&tier=GOLD", None).await;
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["games"], 16);
    assert_eq!(v["lowData"], false);
    // Diamond+: only 4 games on 26.10 -> previous patch, which has more.
    let (_, v) = get(&app, "/v1/stats/103?role=mid&tier=DIAMOND", None).await;
    assert_eq!(v["patch"], "26.9");
    assert_eq!(v["fromPreviousPatch"], true);
    assert_eq!(v["games"], 30);
    // The cache is per bracket.
    let (_, v) = get(&app, "/v1/stats/103?role=mid&tier=GOLD", None).await;
    assert_eq!(v["games"], 16);
}

#[tokio::test]
async fn missing_role_uses_most_played_in_the_bracket() {
    let app = app_with("26.10.1", &[], 1, |r| {
        seed_in(r, "26.10", Tier::Silver, 103, Role::Mid, 5);
        seed_in(r, "26.10", Tier::Diamond, 103, Role::Top, 2);
    })
    .await;
    let (_, v) = get(&app, "/v1/stats/103?tier=ALL", None).await;
    assert_eq!(v["role"], "mid");
    let (_, v) = get(&app, "/v1/stats/103", None).await;
    assert_eq!(v["role"], "top");
}

#[tokio::test]
async fn meta_total_counts_every_tier_and_lists_brackets() {
    let app = app_with("26.10.1", &[], 1, ladder).await;
    let (st, v) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["totalMatches"], 15);
    assert_eq!(
        v["bracketMatches"],
        json!({"ALL": 15, "SILVER": 14, "GOLD": 12, "PLATINUM": 9,
               "EMERALD": 5, "DIAMOND": 5, "MASTER": 5})
    );
}

fn full_match(id: &str) -> Value {
    let mut m: Value = serde_json::from_str(include_str!("fixtures/match_full.json")).unwrap();
    m["metadata"]["matchId"] = json!(id);
    m
}

async fn mount_player(server: &MockServer) {
    Mock::given(method("GET"))
        .and(path("/riot/account/v1/accounts/by-riot-id/Joueur%200/EUW"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "puuid": "puuid-0", "gameName": "Joueur 0", "tagLine": "EUW"
        })))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/summoner/v4/summoners/by-puuid/puuid-0"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"profileIconId": 7, "summonerLevel": 250})),
        )
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/league/v4/entries/by-puuid/puuid-0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
            "queueType": "RANKED_SOLO_5x5", "tier": "EMERALD", "rank": "IV",
            "leaguePoints": 12, "wins": 40, "losses": 38
        }])))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/match/v5/matches/by-puuid/puuid-0/ids"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!(["EUW1_1", "EUW1_2"])))
        .mount(server)
        .await;
    for id in ["EUW1_1", "EUW1_2"] {
        Mock::given(method("GET"))
            .and(path(format!("/lol/match/v5/matches/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(full_match(id)))
            .expect(1)
            .mount(server)
            .await;
    }
}

#[tokio::test]
async fn profile_history_and_lp_routes() {
    let server = MockServer::start().await;
    mount_player(&server).await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |_| {}).await;
    let (st, _) = get(&app, "/v1/profile/Joueur%200/EUW", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    let (st, v) = get(&app, "/v1/profile/Joueur%200/EUW", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["puuid"], "puuid-0");
    assert_eq!(v["gameName"], "Joueur 0");
    assert_eq!(v["summonerLevel"], 250);
    assert_eq!(v["solo"]["tier"], "EMERALD");
    assert_eq!(v["solo"]["queue"], "solo");
    assert_eq!(v["flex"], Value::Null);
    assert_eq!(v["recent"], json!({"games": 2, "wins": 2}));
    assert_eq!(v["topChampions"][0]["championName"], "Ahri");

    let (st, v) = get(&app, "/v1/history/puuid-0?start=0&count=50", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["matches"].as_array().unwrap().len(), 2);
    assert_eq!(v["hasMore"], false);
    let m = &v["matches"][0];
    assert_eq!(m["matchId"], "EUW1_1");
    assert_eq!(m["durationS"], 1835);
    assert_eq!(m["participants"].as_array().unwrap().len(), 10);
    assert_eq!(m["participants"][0]["items"].as_array().unwrap().len(), 7);

    let (st, v) = get(&app, "/v1/lp/puuid-0", Some("s")).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["points"].as_array().unwrap().len(), 1);
    assert_eq!(v["points"][0]["lp"], 12);
    assert!(v["points"][0]["at"].is_number());
    // Champion and role breakdown, from what the history just stored.
    let (st, v) = get(&app, "/v1/performance/puuid-0?count=10", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["games"], 2);
    assert_eq!(v["champions"][0]["championName"], "Ahri");
    assert_eq!(v["roles"][0]["role"], "mid");
    let (st, v) = get(&app, "/v1/performance/puuid-0?queue=450", Some("s")).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["games"], 0);
    for bad in ["queue=9999", "count=0", "count=101", "count=x"] {
        let (st, _) = get(&app, &format!("/v1/performance/puuid-0?{bad}"), Some("s")).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (st, _) = get(&app, "/v1/performance/bad%20puuid", Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    // Each match body was fetched once (`expect(1)`, checked on drop).
}

#[tokio::test]
async fn unknown_player_is_404_with_a_french_message() {
    let server = MockServer::start().await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/profile/Personne/EUW", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(v["error"], "not_found");
    assert_eq!(v["message"], "Joueur introuvable : Personne#EUW");
}

#[tokio::test]
async fn malformed_profile_or_history_requests_are_400() {
    let server = MockServer::start().await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/profile/ab/EUW", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(v["error"], "bad_request");
    let (st, _) = get(&app, "/v1/history/puuid-0?count=abc", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    for q in ["abc", "9999", "0"] {
        let (st, _) = get(&app, &format!("/v1/history/puuid-0?queue={q}"), None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "queue={q}");
    }
    let (st, _) = get(&app, "/v1/history/bad%20puuid", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, v) = get(&app, "/v1/lp/someone", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["points"], json!([]));
}

#[tokio::test]
async fn riot_rate_limit_is_503_rate_limited() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/riot/account/v1/accounts/by-riot-id/Joueur/EUW"))
        .respond_with(ResponseTemplate::new(429).insert_header("Retry-After", "1"))
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/profile/Joueur/EUW", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(v["error"], "rate_limited");
}

#[tokio::test]
async fn wrong_key_of_the_same_length_is_401() {
    let app = app_with("26.10.1", &["secret"], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/meta", Some("secreT")).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(v, json!({"error": "unauthorized"}));
    let (st, _) = get(&app, "/v1/meta", Some("secret")).await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn tierlist_compares_with_an_archived_previous_patch() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.9", 103, Role::Mid, 8);
        let keep = ["26.10".to_string()];
        r.archive_patches_except(&keep).unwrap();
        r.delete_patches_except(&keep).unwrap();
        seed(r, "26.10", 103, Role::Mid, 6);
        seed(r, "26.10", 266, Role::Top, 4);
        seed(r, "26.10", 51, Role::Adc, 2); // under MIN_GAMES
    })
    .await;
    let (st, v) = get(&app, "/v1/tierlist", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["previousPatch"], "26.9");
    assert_eq!(v["matches"], 12);
    let entries = v["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2, "{entries:?}");
    let e = |id: u64| entries.iter().find(|e| e["championId"] == id).unwrap();
    assert_eq!(e(103)["games"], 6);
    assert!(e(103)["winRateDelta"].is_number());
    assert!(e(103)["pickRateDelta"].is_number());
    // No previous figures for this champion: no delta.
    assert!(e(266)["winRateDelta"].is_null());
    // Role filter and bad input.
    let (_, v) = get(&app, "/v1/tierlist?role=top", None).await;
    assert_eq!(v["entries"].as_array().unwrap().len(), 1);
    let (st, _) = get(&app, "/v1/tierlist?role=nope", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = get(&app, "/v1/tierlist?patch=1.1", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    // The archived patch can be asked for as well.
    let (st, v) = get(&app, "/v1/tierlist?patch=26.9", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["matches"], 8);
    assert!(v["previousPatch"].is_null());
    assert!(v["entries"][0]["winRateDelta"].is_null());
}

#[tokio::test]
async fn home_gives_everything_in_one_call_with_two_patches() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.9", 103, Role::Mid, 8);
        seed(r, "26.10", 103, Role::Mid, 8);
        seed(r, "26.10", 266, Role::Top, 5);
    })
    .await;
    let (st, v) = get(&app, "/v1/home", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["previousPatch"], "26.9");
    assert_eq!(v["matches"], 13);
    assert_eq!(v["totalMatches"], 13);
    assert_eq!(v["crawler"]["status"], "ok");
    assert_eq!(v["topByRole"].as_array().unwrap().len(), 2);
    assert_eq!(v["topByRole"][0]["entries"][0]["championId"], 266);
    // Every game bans the champion it picks: 103 banned in 8 of 13 games.
    assert_eq!(v["mostBanned"][0]["championId"], 103);
    assert_eq!(v["mostBanned"][0]["bans"], 8);
    assert!(v["rising"].is_array() && v["falling"].is_array());
    let (st, _) = get(&app, "/v1/home?tier=NOPE", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    // Second call served from the cache: same figures.
    let (_, w) = get(&app, "/v1/home", None).await;
    assert_eq!(w["topByRole"], v["topByRole"]);
}

#[tokio::test]
async fn leaderboard_serves_the_cached_ladder_and_validates_parameters() {
    use hpl_server::db::LadderRow;
    let app = app_with("26.10.1", &[], 10, |r| {
        let rows: Vec<LadderRow> = (0..6u32)
            .map(|i| LadderRow {
                puuid: format!("p{i}"),
                tier: Tier::Challenger,
                lp: 1000 - i * 10,
                wins: 20 + i,
                losses: 10,
            })
            .collect();
        r.replace_ladder_tier(
            hpl_shared::LadderQueue::Solo,
            Tier::Challenger,
            &rows,
            5_000,
            0,
        )
        .unwrap();
        r.save_ladder_name("p0", "Premier", "EUW", 1).unwrap();
    })
    .await;
    let (st, v) = get(&app, "/v1/leaderboard", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["queue"], "solo");
    assert_eq!(v["region"], "euw1");
    assert_eq!(v["total"], 6);
    assert_eq!(v["updatedAt"], 5000);
    assert_eq!(v["podium"].as_array().unwrap().len(), 3);
    assert_eq!(v["podium"][0]["gameName"], "Premier");
    assert!(v["podium"][1]["gameName"].is_null());
    assert_eq!(v["entries"].as_array().unwrap().len(), 3);
    assert_eq!(v["entries"][0]["rank"], 4);
    let (_, v) = get(&app, "/v1/leaderboard?queue=flex&region=EUW1&limit=2", None).await;
    assert_eq!(v["total"], 0);
    let (_, v) = get(&app, "/v1/leaderboard?limit=1&offset=1&role=mid", None).await;
    assert_eq!(v["entries"][0]["rank"], 5);
    for bad in [
        "queue=aram",
        "region=na1",
        "role=nope",
        "limit=0",
        "limit=301",
        "limit=x",
        "offset=-1",
        "offset=10001",
    ] {
        let (st, _) = get(&app, &format!("/v1/leaderboard?{bad}"), None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
    // This server serves no Korea: said, not answered with EUW places.
    let (st, _) = get(&app, "/v1/leaderboard?region=kr", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn patch_changes_come_from_two_data_dragon_versions() {
    let server = MockServer::start().await;
    // Mounted before `app_on`'s own versions mock, so this one answers.
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!(["26.10.1", "26.9.1"])))
        .mount(&server)
        .await;
    for (version, suffix) in [("26.10.1", "cur"), ("26.9.1", "prev")] {
        for kind in ["champion", "item"] {
            let body = std::fs::read_to_string(format!(
                "{}/tests/fixtures/ddragon/{kind}_{suffix}.json",
                env!("CARGO_MANIFEST_DIR")
            ))
            .unwrap();
            Mock::given(method("GET"))
                .and(path(format!("/cdn/{version}/data/fr_FR/{kind}.json")))
                .respond_with(ResponseTemplate::new(200).set_body_string(body))
                .expect(1) // cached: the second request does not download again
                .mount(&server)
                .await;
        }
    }
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/patch-changes", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["previousPatch"], "26.9");
    assert_eq!(v["champions"].as_array().unwrap().len(), 2);
    assert_eq!(v["champions"][1]["name"], "Ahri");
    assert_eq!(v["champions"][1]["stats"][0]["stat"], "hp");
    let kinds: Vec<_> = v["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["kind"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(kinds, ["changed", "removed", "added"]);
    let (st, again) = get(&app, "/v1/patch-changes", None).await;
    assert_eq!((st, again), (StatusCode::OK, v));
}

async fn mount_patch_files(server: &MockServer, delay: std::time::Duration) {
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!(["26.10.1", "26.9.1"])))
        .mount(server)
        .await;
    for (version, suffix) in [("26.10.1", "cur"), ("26.9.1", "prev")] {
        for kind in ["champion", "item"] {
            let body = std::fs::read_to_string(format!(
                "{}/tests/fixtures/ddragon/{kind}_{suffix}.json",
                env!("CARGO_MANIFEST_DIR")
            ))
            .unwrap();
            Mock::given(method("GET"))
                .and(path(format!("/cdn/{version}/data/fr_FR/{kind}.json")))
                .respond_with(
                    ResponseTemplate::new(200)
                        .set_body_string(body)
                        .set_delay(delay),
                )
                .expect(1)
                .mount(server)
                .await;
        }
    }
}

#[tokio::test]
async fn concurrent_patch_changes_requests_download_the_files_once() {
    let server = MockServer::start().await;
    // Slow files, so the three requests really overlap; each file `expect(1)`.
    mount_patch_files(&server, std::time::Duration::from_millis(300)).await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (a, b, c) = tokio::join!(
        get(&app, "/v1/patch-changes", None),
        get(&app, "/v1/patch-changes", None),
        get(&app, "/v1/patch-changes", None),
    );
    for (st, v) in [a, b, c] {
        assert_eq!(st, StatusCode::OK, "{v}");
        assert_eq!(v["previousPatch"], "26.9");
    }
}

#[tokio::test]
async fn malformed_versions_file_is_an_error_and_nothing_is_cached() {
    for bad in [json!([]), json!([""]), json!([26]), json!({"a": 1})] {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/api/versions.json"))
            .respond_with(ResponseTemplate::new(200).set_body_json(&bad))
            .mount(&server)
            .await;
        let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
        let (st, _) = get(&app, "/v1/patch-changes", None).await;
        assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE, "{bad}");
    }
}

#[tokio::test]
async fn oversized_data_dragon_body_is_refused() {
    let server = server_with_huge_item().await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, _) = get(&app, "/v1/patch-changes", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
}

async fn server_with_huge_item() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!(["26.10.1", "26.9.1"])))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"^/cdn/.*/champion\.json$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"data": {}})))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"^/cdn/.*/item\.json$"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(vec![b' '; 21 * 1024 * 1024]))
        .mount(&server)
        .await;
    server
}

#[tokio::test]
async fn rotation_is_fetched_once_and_served_from_the_cache() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/platform/v3/champion-rotations"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "freeChampionIds": [1, 22, 103],
            "freeChampionIdsForNewPlayers": [18, 81],
            "maxNewPlayerLevel": 10
        })))
        .expect(1)
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/rotation", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["freeChampionIds"], json!([1, 22, 103]));
    assert_eq!(v["freeChampionIdsForNewPlayers"], json!([18, 81]));
    assert_eq!(v["maxNewPlayerLevel"], 10);
    let (st, again) = get(&app, "/v1/rotation", None).await;
    assert_eq!((st, again), (StatusCode::OK, v));
}

#[tokio::test]
async fn rotation_unavailable_is_503() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/platform/v3/champion-rotations"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, _) = get(&app, "/v1/rotation", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn empty_rotation_from_riot_is_503() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/platform/v3/champion-rotations"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "freeChampionIds": [],
            "freeChampionIdsForNewPlayers": [],
            "maxNewPlayerLevel": 10
        })))
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &[], 10, |_| {}).await;
    let (st, _) = get(&app, "/v1/rotation", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn champion_patches_curve_mixes_archive_and_live_patches() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.8", 103, Role::Mid, 8);
        seed(r, "26.9", 103, Role::Mid, 6);
        seed(r, "26.9", 266, Role::Top, 4);
        let keep = ["26.10".to_string()];
        r.archive_patches_except(&keep).unwrap();
        r.delete_patches_except(&keep).unwrap();
        seed(r, "26.10", 103, Role::Mid, 5);
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/103/patches", None).await;
    assert_eq!(st, StatusCode::OK);
    let pts = v["points"].as_array().unwrap();
    let patches: Vec<&str> = pts.iter().map(|p| p["patch"].as_str().unwrap()).collect();
    assert_eq!(patches, ["26.8", "26.9", "26.10"]);
    assert_eq!(pts[0]["games"], 8);
    // 6 games of 103 over the 10 matches of 26.9, exact from the archive.
    assert!((pts[1]["pickRate"].as_f64().unwrap() - 0.6).abs() < 1e-9);
    assert_eq!(pts[2]["games"], 5);
    assert_eq!(pts[2]["lowData"], false);
    // Unknown champion: 404, not an empty 200.
    let (st, _) = get(&app, "/v1/champion/777/patches", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    // A champion that is only in one patch has one point.
    let (_, v) = get(&app, "/v1/champion/266/patches?role=top", None).await;
    assert_eq!(v["points"].as_array().unwrap().len(), 1);
    assert_eq!(v["points"][0]["patch"], "26.9");
    for bad in [
        "/v1/champion/x/patches",
        "/v1/champion/0/patches",
        "/v1/champion/1/patches?role=zz",
        "/v1/champion/1/patches?tier=NOPE",
    ] {
        let (st, _) = get(&app, bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn a_patch_both_stored_and_archived_is_one_point_on_the_curve() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.9", 103, Role::Mid, 6);
        seed(r, "26.10", 103, Role::Mid, 5);
        // Archived but not purged yet: the patch is in `matches` AND `patch_totals`.
        r.archive_patches_except(&["26.10".to_string()]).unwrap();
    })
    .await;
    let (_, v) = get(&app, "/v1/champion/103/patches", None).await;
    let patches: Vec<&str> = v["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["patch"].as_str().unwrap())
        .collect();
    assert_eq!(patches, ["26.9", "26.10"]);
}

#[tokio::test]
async fn stats_carry_variants_and_the_role_split() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.10", 103, Role::Mid, 12);
        seed(r, "26.10", 103, Role::Top, 4);
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::OK);
    let share = v["roleShare"].as_array().unwrap();
    assert_eq!(share.len(), 2);
    assert_eq!(share[0]["role"], "mid");
    assert_eq!(share[0]["games"], 12);
    assert!((share[0]["share"].as_f64().unwrap() - 0.75).abs() < 1e-9);
    // One identical rune page and core in every game: one variant each, and
    // the recommended page is the same.
    assert_eq!(v["runeVariants"].as_array().unwrap().len(), 1);
    assert_eq!(v["runeVariants"][0]["games"], 12);
    assert_eq!(v["runeVariants"][0]["value"], v["runes"]["value"]);
    assert_eq!(v["coreVariants"].as_array().unwrap().len(), 1);
}

/// Yone support: a handful of games is no build, the usual lane answers.
#[tokio::test]
async fn a_lane_hardly_ever_played_gives_the_usual_one() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed(r, "26.10", 777, Role::Mid, 100);
        seed(r, "26.10", 777, Role::Top, 20);
        seed(r, "26.10", 777, Role::Support, 2);
        // Too few games everywhere: nothing better to give.
        seed(r, "26.10", 103, Role::Mid, 40);
        seed(r, "26.10", 103, Role::Adc, 1);
    })
    .await;
    for (champion, asked, given) in [
        (777, "support", "mid"),
        (777, "jungle", "mid"),
        (777, "top", "top"),
        (103, "adc", "adc"),
    ] {
        let (st, v) = get(&app, &format!("/v1/stats/{champion}?role={asked}"), None).await;
        assert_eq!(st, StatusCode::OK, "{v}");
        assert_eq!(v["role"], given, "{champion} {asked}");
    }
    let (st, _) = get(&app, "/v1/stats/103?role=jungle", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn matchups_give_exact_winrates_and_hide_small_pairs() {
    // Champion 1 mid meets champion 2 (80 games, wins 60) and champion 3
    // (10 games): only the first pair is shown. Junglers never mix in.
    let app = app_with("26.10.1", &[], 4, |r| {
        let mut n = 0;
        for (opp, games, wins) in [(2u32, 80usize, 60usize), (3, 10, 10)] {
            for i in 0..games {
                n += 1;
                let id = format!("M{n}");
                let win = i < wins;
                let mut mine = build("26.10", 1, Role::Mid, 0);
                mine.match_id = id.clone();
                mine.win = win;
                let mut theirs = build("26.10", opp, Role::Mid, 0);
                theirs.match_id = id.clone();
                theirs.win = !win;
                let mut jg = build("26.10", 50, Role::Jungle, 0);
                jg.match_id = id.clone();
                jg.win = win;
                r.insert_match(&id, "26.10", Tier::Diamond, 1, &[mine, theirs, jg], &[])
                    .unwrap();
            }
        }
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/1/matchups", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["role"], "mid");
    assert_eq!(v["games"], 90);
    let m = v["matchups"].as_array().unwrap();
    assert_eq!(m.len(), 1);
    assert_eq!(m[0]["opponentId"], 2);
    assert_eq!(m[0]["games"], 80);
    assert!((m[0]["winRate"].as_f64().unwrap() - 0.75).abs() < 1e-9);
    assert_eq!(v["best"][0]["opponentId"], 2);
    assert!(v["worst"].as_array().unwrap().is_empty());
    // The same duel seen from champion 2.
    let (_, v) = get(&app, "/v1/champion/2/matchups?role=mid", None).await;
    assert!((v["matchups"][0]["winRate"].as_f64().unwrap() - 0.25).abs() < 1e-9);
    assert_eq!(v["worst"][0]["opponentId"], 1);
    // Unknown champion, bad inputs.
    let (st, _) = get(&app, "/v1/champion/777/matchups", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    for bad in [
        "/v1/champion/x/matchups",
        "/v1/champion/1/matchups?role=zz",
        "/v1/champion/1/matchups?tier=NOPE",
    ] {
        let (st, _) = get(&app, bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

fn live_body() -> Value {
    json!({
        "gameId": 4242, "gameType": "MATCHED_GAME", "gameStartTime": 1_700_000_000_000u64,
        "mapId": 11, "gameLength": 300, "platformId": "EUW1", "gameMode": "CLASSIC",
        "gameQueueConfigId": 420,
        "bannedChampions": [{"pickTurn": 1, "championId": 266, "teamId": 100}],
        "observers": {"encryptionKey": "do-not-forward"},
        "participants": [
            {"championId": 103, "profileIconId": 29, "bot": false, "teamId": 100,
             "puuid": "puuid-0", "spell1Id": 4, "spell2Id": 14, "riotId": "Joueur 0#EUW",
             "perks": {"perkIds": [8112, 8126], "perkStyle": 8100, "perkSubStyle": 8000},
             "gameCustomizationObjects": []},
            {"championId": 22, "profileIconId": 1, "bot": true, "teamId": 200,
             "spell1Id": 4, "spell2Id": 7}
        ]
    })
}

#[tokio::test]
async fn live_route_maps_the_game_caches_it_and_hides_the_observer_key() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/puuid-0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(live_body()))
        .expect(1)
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |_| {}).await;
    let (st, _) = get(&app, "/v1/live/puuid-0", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, v) = get(&app, "/v1/live/puuid-0", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["gameId"], 4242);
    assert_eq!(v["queueId"], 420);
    assert_eq!(v["participants"].as_array().unwrap().len(), 2);
    assert_eq!(v["participants"][0]["keystoneId"], 8112);
    assert_eq!(v["participants"][1]["puuid"], "");
    assert!(!v.to_string().contains("do-not-forward"));
    // Second read: served from the cache (the mock expects a single call).
    let (st, _) = get(&app, "/v1/live/puuid-0", Some("s")).await;
    assert_eq!(st, StatusCode::OK);
}

/// Apps up to 0.79.0 still ask: "not in a game", and nothing asked to Riot.
#[tokio::test]
async fn loading_and_tags_routes_answer_nothing() {
    let server = MockServer::start().await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |_| {}).await;
    for uri in ["/v1/live/puuid-0/loading", "/v1/live/puuid-0/tags"] {
        let (st, _) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::UNAUTHORIZED);
        let (st, v) = get(&app, uri, Some("s")).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{v}");
        assert_eq!(v["error"], "not_in_game");
    }
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn live_route_guesses_the_lanes_from_the_stored_games() {
    let server = MockServer::start().await;
    let players: Vec<_> = (0..5u32)
        .map(|i| {
            json!({"championId": 100 + i, "profileIconId": 1, "bot": false, "teamId": 100,
                "puuid": format!("p{i}"), "spell1Id": 4, "spell2Id": if i == 2 { 11 } else { 7 }})
        })
        .collect();
    let mut body = live_body();
    body["mapId"] = json!(11);
    body["participants"] = json!(players);
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/puuid-0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |r| {
        for (champ, role) in [
            (100, Role::Support),
            (101, Role::Top),
            (103, Role::Mid),
            (104, Role::Adc),
        ] {
            let mut row = build("26.10", champ, role, 0);
            row.match_id = format!("lane-{champ}");
            r.insert_match(&row.match_id.clone(), "26.10", Tier::Gold, 1, &[row], &[])
                .unwrap();
        }
    })
    .await;
    let (st, v) = get(&app, "/v1/live/puuid-0", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let roles: Vec<&Value> = v["participants"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["role"])
        .collect();
    assert_eq!(roles, ["support", "top", "jungle", "mid", "adc"]);
}

/// One ranked game "M1" (blue wins) of `me`, ally `ann` and foe `bob`, and the
/// two LP readings around it.
fn seed_shared_game(r: &Repo) {
    let body = include_str!("fixtures/match_full.json");
    let mut game =
        hpl_server::player::parse::parse_match(&serde_json::from_str(body).unwrap()).unwrap();
    (game.match_id, game.queue_id, game.remake) = ("M1".into(), 420, false);
    (game.game_creation, game.duration_s) = (600_000, 1800);
    for (i, p) in game.participants.iter_mut().enumerate() {
        p.puuid = match i {
            0 => "me".to_string(),
            1 => "ann".to_string(),
            5 => "bob".to_string(),
            _ => format!("x{i}"),
        };
        (p.team_id, p.win) = (if i < 5 { 100 } else { 200 }, i < 5);
    }
    r.put_match_summary(&game).unwrap();
    for (at, lp, wins) in [(0, 40, 10), (3_000_000, 61, 11)] {
        let point = hpl_shared::LpPoint {
            at,
            tier: "GOLD".into(),
            division: "II".into(),
            lp,
            wins,
            losses: 10,
        };
        r.record_lp("me", &point, 0).unwrap();
    }
}

#[tokio::test]
async fn met_and_lp_are_answered_from_the_stored_games() {
    let app = app_with("26.10.1", &[], 10, seed_shared_game).await;
    let (st, v) = get(&app, "/v1/met/me?with=ann,bob,nobody", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(
        v["players"],
        json!([
            {"puuid": "ann", "games": 1, "wins": 1, "together": 1, "togetherWins": 1, "lastAt": 600_000},
            {"puuid": "bob", "games": 1, "wins": 1, "together": 0, "togetherWins": 0, "lastAt": 600_000},
        ])
    );
    let many = ["a"; 11].join(",");
    for bad in ["/v1/met/me", &format!("/v1/met/me?with={many}")] {
        let (st, _) = get(&app, bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (st, v) = get(&app, "/v1/lp/me", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["games"], json!([{"matchId": "M1", "delta": 21}]));
}

#[tokio::test]
async fn live_route_errors() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/idle"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/busy"))
        .respond_with(ResponseTemplate::new(429).insert_header("Retry-After", "1"))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/broken"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/live/idle", Some("s")).await;
    assert_eq!(
        (st, v["error"].as_str()),
        (StatusCode::NOT_FOUND, Some("not_in_game"))
    );
    // "Not in a game" is cached: the mock allows one call only.
    let (st, _) = get(&app, "/v1/live/idle", Some("s")).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    // A friend check shares that answer.
    let (st, v) = get(&app, "/v1/live/idle?presence=true", Some("s")).await;
    assert_eq!(
        (st, v["error"].as_str()),
        (StatusCode::NOT_FOUND, Some("not_in_game"))
    );
    let (st, v) = get(&app, "/v1/live/busy", Some("s")).await;
    assert_eq!(
        (st, v["error"].as_str()),
        (StatusCode::SERVICE_UNAVAILABLE, Some("rate_limited"))
    );
    let (st, v) = get(&app, "/v1/live/broken", Some("s")).await;
    assert_eq!(
        (st, v["error"].as_str()),
        (StatusCode::BAD_GATEWAY, Some("riot_unavailable"))
    );
    // A malformed puuid never reaches Riot.
    let (st, _) = get(&app, "/v1/live/bad%20puuid", Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = get(&app, &format!("/v1/live/{}", "a".repeat(101)), Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn live_players_route_spends_at_most_twenty_calls_and_caches() {
    let server = MockServer::start().await;
    let mut body = live_body();
    // Ten real players.
    body["participants"] = json!((0..10)
        .map(|i| json!({
            "championId": 100 + i, "profileIconId": 1, "bot": false,
            "teamId": if i < 5 { 100 } else { 200 },
            "puuid": format!("pl{i}"), "spell1Id": 4, "spell2Id": 14,
            "riotId": format!("Joueur {i}#EUW")
        }))
        .collect::<Vec<_>>());
    Mock::given(method("GET"))
        .and(path("/lol/spectator/v5/active-games/by-summoner/pl0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(wiremock::matchers::path_regex(
            r"^/lol/league/v4/entries/by-puuid/pl\d$",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
            "queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "II",
            "leaguePoints": 40, "wins": 10, "losses": 8
        }])))
        .expect(10)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(wiremock::matchers::path_regex(
            r"^/lol/champion-mastery/v4/champion-masteries/by-puuid/pl\d/by-champion/\d+$",
        ))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"championLevel": 7, "championPoints": 50_000})),
        )
        .expect(10)
        .mount(&server)
        .await;
    let app = app_on(&server, "26.10.1", &["s"], 10, |_| {}).await;
    let (st, v) = get(&app, "/v1/live/pl0/players", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["partial"], false);
    assert_eq!(v["players"].as_array().unwrap().len(), 10);
    assert_eq!(v["players"][2]["solo"]["tier"], "GOLD");
    assert_eq!(v["players"][2]["mastery"]["points"], 50_000);
    // Cached: the mocks above accept exactly 10 + 10 calls.
    let (st, v2) = get(&app, "/v1/live/pl0/players", Some("s")).await;
    assert_eq!((st, &v2), (StatusCode::OK, &v));
    let (st, _) = get(&app, "/v1/live/bad%20puuid/players", Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = get(&app, "/v1/live/idle/players", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
}

/// `n` games of 20 minutes of champion 103 mid with `cs` creeps each.
fn seed_figures(repo: &Repo, patch: &str, n: usize, cs: u32) {
    for i in 0..n {
        let mut b = build(patch, 103, Role::Mid, i);
        b.extra = hpl_server::types::BuildExtra {
            duration_s: Some(1200),
            queue_id: Some(420),
            kills: Some(5),
            deaths: Some(3),
            assists: Some(7),
            cs: Some(cs),
            gold: Some(9000),
            damage: Some(16_000),
            vision_score: Some(10),
            damage_taken: Some(12_000),
            ..Default::default()
        };
        repo.insert_match(
            &b.match_id,
            patch,
            Tier::Diamond,
            1_700_000_000_000,
            std::slice::from_ref(&b),
            &[],
        )
        .unwrap();
    }
}

#[tokio::test]
async fn averages_give_exact_figures_and_flag_small_samples() {
    let app = app_with("26.10.1", &["s"], 4, |r| {
        seed_figures(r, "26.10", 5, 140);
    })
    .await;
    let (st, _) = get(&app, "/v1/champion/103/averages", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, v) = get(&app, "/v1/champion/103/averages", Some("s")).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["role"], "mid");
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["games"], 5);
    assert_eq!(v["lowData"], false);
    assert_eq!(v["fromPreviousPatch"], false);
    assert_eq!(v["csPerMin"], 7.0);
    assert_eq!(v["goldPerMin"], 450.0);
    assert_eq!(v["kills"], 5.0);
}

#[tokio::test]
async fn averages_fall_back_to_the_previous_patch_when_it_has_more_games() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_figures(r, "26.9", 6, 100);
        seed_figures(r, "26.10", 2, 200);
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/103/averages?role=mid", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["patch"], "26.9");
    assert_eq!(v["fromPreviousPatch"], true);
    assert_eq!(v["games"], 6);
    assert_eq!(v["csPerMin"], 5.0);
}

#[tokio::test]
async fn averages_without_figures_are_no_data_and_bad_input_is_refused() {
    let app = app_with("26.10.1", &[], 4, |r| {
        // Games stored before the figures existed.
        seed(r, "26.10", 103, Role::Mid, 5);
    })
    .await;
    for absent in [
        "/v1/champion/103/averages",
        "/v1/champion/999/averages",
        "/v1/champion/103/averages?role=top",
    ] {
        let (st, v) = get(&app, absent, None).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{absent}");
        assert_eq!(v["error"], "no_data", "{absent}");
    }
    for bad in [
        "/v1/champion/0/averages",
        "/v1/champion/x/averages",
        "/v1/champion/1/averages?role=zz",
        "/v1/champion/1/averages?tier=NOPE",
        "/v1/champion/1/averages?tier=GOLD&max=IRON",
    ] {
        let (st, _) = get(&app, bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

/// Same figures as [`seed_figures`], in any role, tier and queue.
fn seed_lane(repo: &Repo, patch: &str, tier: Tier, role: Role, queue: u32, n: usize) {
    for i in 0..n {
        let mut b = build(patch, 103, role, i);
        b.match_id = format!("{}-{queue}-{}", tier.as_riot(), b.match_id);
        b.extra = hpl_server::types::BuildExtra {
            duration_s: Some(1200),
            queue_id: Some(queue),
            kills: Some(5),
            deaths: Some(3),
            assists: Some(7),
            cs: Some(140),
            gold: Some(9000),
            damage: Some(16_000),
            vision_score: Some(10),
            damage_taken: Some(12_000),
            ..Default::default()
        };
        repo.insert_match(
            &b.match_id,
            patch,
            tier,
            1_700_000_000_000,
            std::slice::from_ref(&b),
            &[],
        )
        .unwrap();
    }
}

#[tokio::test]
async fn averages_default_role_only_looks_at_usable_games() {
    // The only game of the new patch is in another queue.
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_lane(r, "26.9", Tier::Diamond, Role::Mid, 420, 40);
        seed_lane(r, "26.10", Tier::Diamond, Role::Top, 440, 1);
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/103/averages", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["role"], "mid");
    assert_eq!(v["games"], 40);
    assert_eq!(v["fromPreviousPatch"], true);

    // One usable off-role game does not outweigh the previous patch.
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_lane(r, "26.9", Tier::Diamond, Role::Mid, 420, 40);
        seed_lane(r, "26.10", Tier::Diamond, Role::Top, 420, 1);
    })
    .await;
    let (_, v) = get(&app, "/v1/champion/103/averages", None).await;
    assert_eq!((&v["role"], &v["games"]), (&json!("mid"), &json!(40)));
}

#[tokio::test]
async fn averages_served_from_an_older_patch_say_so() {
    // Nothing at all is stored for the current patch yet.
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_lane(r, "26.9", Tier::Diamond, Role::Mid, 420, 6);
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/103/averages", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["patch"], "26.9");
    assert_eq!(v["fromPreviousPatch"], true);
}

#[tokio::test]
async fn averages_keep_the_current_patch_when_the_previous_has_fewer_games() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_lane(r, "26.9", Tier::Diamond, Role::Mid, 420, 2);
        seed_lane(r, "26.10", Tier::Diamond, Role::Mid, 420, 3);
    })
    .await;
    for url in [
        "/v1/champion/103/averages",
        "/v1/champion/103/averages?role=mid",
    ] {
        let (_, v) = get(&app, url, None).await;
        assert_eq!(v["patch"], "26.10", "{url}");
        assert_eq!(v["games"], 3, "{url}");
        assert_eq!(v["fromPreviousPatch"], false, "{url}");
        assert_eq!(v["lowData"], true, "{url}");
    }
}

#[tokio::test]
async fn averages_cache_separates_roles_and_tier_ranges() {
    let app = app_with("26.10.1", &[], 4, |r| {
        seed_lane(r, "26.10", Tier::Diamond, Role::Mid, 420, 5);
        seed_lane(r, "26.10", Tier::Gold, Role::Mid, 420, 3);
        seed_lane(r, "26.10", Tier::Diamond, Role::Top, 420, 4);
    })
    .await;
    for (query, games) in [
        ("role=mid&tier=DIAMOND", 5),
        ("role=top&tier=DIAMOND", 4),
        ("role=mid&tier=GOLD", 8),
        ("role=mid&tier=GOLD&max=PLATINUM", 3),
    ] {
        let (_, v) = get(&app, &format!("/v1/champion/103/averages?{query}"), None).await;
        assert_eq!(v["games"], games, "{query}");
    }
}

async fn post(app: &Router, uri: &str, key: Option<&str>) -> (StatusCode, Value) {
    let mut req = Request::builder().method("POST").uri(uri);
    if let Some(k) = key {
        req = req.header("x-hpl-key", k);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn season_import_is_requested_then_reported() {
    let app = app_with("26.10.1", &["s"], 1, |_| {}).await;
    let key = Some("s");
    let (st, v) = get(&app, "/v1/season/abc/import", key).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["state"], "not_requested");
    assert_eq!(v["seasonStart"], 1_767_830_400_000_i64);
    let (st, v) = post(&app, "/v1/season/abc/import", key).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["state"], "listing");
    let (st, v) = get(&app, "/v1/season/abc?queue=420", key).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["puuid"], "abc");
    assert_eq!(v["queue"], 420);
    assert_eq!(v["import"]["state"], "listing");
    assert_eq!(v["games"], 0);
    assert_eq!(v["champions"], json!([]));
}

#[tokio::test]
async fn season_routes_need_the_key_and_valid_input() {
    let app = app_with("26.10.1", &["s"], 1, |_| {}).await;
    let (st, _) = post(&app, "/v1/season/abc/import", None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let long = "a".repeat(101);
    for uri in [
        "/v1/season/a.b/import".to_string(),
        format!("/v1/season/{long}/import"),
    ] {
        let (st, _) = post(&app, &uri, Some("s")).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{uri}");
        let (st, _) = get(&app, &uri, Some("s")).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{uri}");
    }
    let (st, _) = get(&app, "/v1/season/a.b", Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = get(&app, "/v1/season/abc?queue=999", Some("s")).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn season_import_can_be_cancelled() {
    let app = app_with("26.10.1", &["s"], 1, |_| {}).await;
    let key = Some("s");
    post(&app, "/v1/season/abc/import", key).await;
    let delete = |uri: &str, key: Option<&str>| {
        let mut req = Request::builder().method("DELETE").uri(uri);
        if let Some(k) = key {
            req = req.header("x-hpl-key", k);
        }
        app.clone().oneshot(req.body(Body::empty()).unwrap())
    };
    let res = delete("/v1/season/abc/import", None).await.unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    let res = delete("/v1/season/a.b/import", key).await.unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let res = delete("/v1/season/abc/import", key).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    let v: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["state"], "not_requested");
    // Another caller who follows this player still has the import.
    let (_, v) = get(&app, "/v1/season/abc/import", key).await;
    assert_eq!(v["state"], "listing");
}

#[tokio::test]
async fn champion_details_synergies_duo_and_off_meta() {
    let app = app_with("26.10.1", &[], 20, |r| {
        seed(r, "26.10", 103, Role::Mid, 60);
        seed(r, "26.10", 64, Role::Jungle, 60);
    })
    .await;
    let (status, d) = get(&app, "/v1/champion/103/details", None).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["role"], "mid");
    assert_eq!(d["games"], 60);
    assert!(d["itemSlots"].as_array().is_some_and(|s| s.len() == 6));
    let (status, _) = get(&app, "/v1/champion/999/details", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, s) = get(&app, "/v1/champion/103/synergies", None).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert!(s["partners"].is_array());
    let (status, duo) = get(&app, "/v1/duo?first=mid&second=jungle", None).await;
    assert_eq!(status, StatusCode::OK, "{duo}");
    assert_eq!(duo["first"], "mid");
    for bad in [
        "/v1/duo?first=mid&second=mid",
        "/v1/duo?first=mid",
        "/v1/tierlist?offmeta=yes",
    ] {
        let (status, _) = get(&app, bad, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (status, t) = get(&app, "/v1/tierlist?offmeta=1", None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(t["entries"]
        .as_array()
        .is_some_and(|e| e.iter().all(|x| x["offMeta"].is_boolean())));
}

#[tokio::test]
async fn wrong_keys_from_one_relayed_source_are_slowed_down() {
    use tower::ServiceExt;
    let app = app_with("26.10.1", &["s"], 10, |_| {}).await;
    let call = |from: &str, key: &str| {
        let req = axum::http::Request::get("/v1/meta")
            .header("x-forwarded-for", from)
            .header(hpl_shared::API_KEY_HEADER, key)
            .body(axum::body::Body::empty())
            .unwrap();
        let app = app.clone();
        async move { app.oneshot(req).await.unwrap().status() }
    };
    for _ in 0..10 {
        assert_eq!(call("203.0.113.5", "x").await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        call("203.0.113.5", "s").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(call("198.51.100.7", "s").await, StatusCode::OK);
}

// --- Open access: callers without a key (`OPEN_ACCESS=true`). ---

/// A server with the access key `s`, open to keyless callers.
async fn open_app(extra: &[(&str, &str)]) -> (&'static MockServer, Router, Arc<Repo>) {
    let server: &'static MockServer = Box::leak(Box::new(MockServer::start().await));
    mount_player(server).await;
    let mut env = vec![("OPEN_ACCESS", "true")];
    env.extend_from_slice(extra);
    let (app, repo) = app_env(server, "26.10.1", &["s"], 10, &env, |r| {
        seed(r, "26.10", 103, Role::Mid, 12);
    })
    .await;
    (server, app, repo)
}

/// One request with the given headers; status, `Retry-After`, JSON body.
async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, Option<String>, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let retry = res
        .headers()
        .get("retry-after")
        .map(|v| v.to_str().unwrap().to_string());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, retry, body)
}

async fn from(app: &Router, source: &str) -> StatusCode {
    send(app, "GET", "/v1/meta", &[("x-forwarded-for", source)])
        .await
        .0
}

#[tokio::test]
async fn keyless_callers_are_refused_unless_access_is_open() {
    let closed = app_with("26.10.1", &["s"], 10, |_| {}).await;
    assert_eq!(
        get(&closed, "/v1/meta", None).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (_, open, _) = open_app(&[]).await;
    assert_eq!(get(&open, "/v1/meta", None).await.0, StatusCode::OK);
    assert_eq!(get(&open, "/v1/meta", Some("")).await.0, StatusCode::OK);
    assert_eq!(get(&open, "/v1/meta", Some("s")).await.0, StatusCode::OK);
    assert_eq!(get(&open, "/v1/meta", Some("x")).await.0, StatusCode::OK);
}

/// Whether `key` is taken as a real one: only key holders see the counters.
async fn trusted(app: &Router, source: &str, key: &str) -> bool {
    let headers = [("x-forwarded-for", source), ("x-hpl-key", key)];
    let (st, _, v) = send(app, "GET", "/v1/meta", &headers).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    v["crawler"]["lastMatchAt"].is_string()
}

#[tokio::test]
async fn an_unknown_key_is_served_like_no_key_and_guessing_stays_slowed_down() {
    let (_, app, _) = open_app(&[]).await;
    assert!(trusted(&app, "203.0.113.5", "s").await);
    for _ in 0..10 {
        assert!(!trusted(&app, "203.0.113.5", "old-key").await);
    }
    // After ten misses the source's keys are no longer looked at for a
    // minute: a lucky guess shows nothing, and nobody gets an error.
    assert!(!trusted(&app, "203.0.113.5", "s").await);
    assert!(trusted(&app, "198.51.100.7", "s").await);
}

#[tokio::test]
async fn an_app_updated_with_old_settings_works_without_a_touch() {
    let (_, app, _) = open_app(&[]).await;
    for old in ["http://localhost:8787", "http://100.84.101.115:8787"] {
        let json = format!(
            r#"{{"serverUrl":"{old}","accessKey":"revoked-key","autoImport":true,
                "flashKey":"F","launchAtStartup":true,"myRiotId":"Joueur 0#EUW"}}"#
        );
        let mut s: hpl_shared::Settings = serde_json::from_str(&json).unwrap();
        s.migrate_accounts();
        s.migrate_server_url();
        assert_eq!(s.server_url, hpl_shared::DEFAULT_SERVER_URL);
        // The app keeps sending the saved key.
        let key = Some(s.access_key.as_str());
        for uri in [
            "/v1/meta",
            "/v1/home",
            "/v1/profile/Joueur%200/EUW",
            "/v1/history/puuid-0",
            "/v1/lp/puuid-0",
            "/v1/performance/puuid-0",
            "/v1/season/puuid-0",
            "/v1/stats/103?role=mid",
            "/v1/tierlist",
        ] {
            let (st, v) = get(&app, uri, key).await;
            assert_eq!(st, StatusCode::OK, "{uri} {v}");
        }
        let header = [("x-hpl-key", s.access_key.as_str())];
        let (st, ..) = send(&app, "POST", "/v1/season/puuid-0/import", &header).await;
        assert_eq!(st, StatusCode::OK);
    }
}

#[tokio::test]
async fn keyless_requests_are_limited_per_source() {
    let (_, app, _) = open_app(&[("ANON_SOURCE_PER_MINUTE", "2")]).await;
    for _ in 0..2 {
        assert_eq!(from(&app, "203.0.113.5").await, StatusCode::OK);
    }
    let (st, retry, v) = send(
        &app,
        "GET",
        "/v1/meta",
        &[("x-forwarded-for", "203.0.113.5")],
    )
    .await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(retry.as_deref(), Some("60"));
    assert_eq!(v["error"], "rate_limited");
    assert!(v["message"].is_string());
    // Another source, and a key holder behind the same address, are served.
    assert_eq!(from(&app, "198.51.100.7").await, StatusCode::OK);
    let (st, ..) = send(
        &app,
        "GET",
        "/v1/meta",
        &[("x-forwarded-for", "203.0.113.5"), ("x-hpl-key", "s")],
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn only_the_address_added_by_the_relay_counts() {
    let (_, app, _) = open_app(&[("ANON_SOURCE_PER_MINUTE", "1")]).await;
    assert_eq!(from(&app, "1.1.1.1, 203.0.113.5").await, StatusCode::OK);
    // A forged first value does not give a new allowance, on one line or two.
    assert_eq!(
        from(&app, "2.2.2.2, 203.0.113.5").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    let (st, ..) = send(
        &app,
        "GET",
        "/v1/meta",
        &[
            ("x-forwarded-for", "3.3.3.3"),
            ("x-forwarded-for", "203.0.113.5"),
        ],
    )
    .await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn an_ipv6_subscriber_has_one_allowance_for_its_whole_prefix() {
    let (_, app, _) = open_app(&[("ANON_SOURCE_PER_MINUTE", "1")]).await;
    assert_eq!(from(&app, "2001:db8:1:2::1").await, StatusCode::OK);
    assert_eq!(
        from(&app, "2001:db8:1:2:aaaa:bbbb:cccc:dddd").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(from(&app, "2001:db8:1:3::1").await, StatusCode::OK);
}

#[tokio::test]
async fn keyless_requests_share_a_global_ceiling() {
    let (_, app, _) = open_app(&[("ANON_PER_MINUTE", "3")]).await;
    for n in 1..=3 {
        assert_eq!(from(&app, &format!("203.0.113.{n}")).await, StatusCode::OK);
    }
    assert_eq!(
        from(&app, "203.0.113.4").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(get(&app, "/v1/meta", Some("s")).await.0, StatusCode::OK);
}

#[tokio::test]
async fn oversized_keyless_requests_are_refused() {
    let (_, app, _) = open_app(&[]).await;
    let uri = format!("/v1/meta?pad={}", "9".repeat(600));
    assert_eq!(get(&app, &uri, None).await.0, StatusCode::BAD_REQUEST);
    assert_ne!(get(&app, &uri, Some("s")).await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn keyless_callers_do_not_see_the_crawler_counters() {
    let (_, app, _) = open_app(&[]).await;
    for uri in ["/v1/meta", "/v1/home"] {
        let (_, mine) = get(&app, uri, Some("s")).await;
        assert_ne!(mine["crawler"]["pendingPlayers"], Value::Null, "{uri}");
        assert!(mine["crawler"]["lastMatchAt"].is_string(), "{uri}");
        assert_eq!(mine["crawler"]["matchesStored24h"], 0, "{uri}");
        let (st, theirs) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::OK, "{uri}");
        assert_eq!(theirs["crawler"]["lastMatchAt"], Value::Null, "{uri}");
        assert_eq!(theirs["crawler"]["pendingPlayers"], json!([]), "{uri}");
        assert_eq!(
            theirs["crawler"]["callsLastHour"],
            json!({"crawler": 0, "players": 0}),
            "{uri}"
        );
    }
}

#[tokio::test]
async fn keyless_riot_calls_stop_at_their_budget_and_leave_key_holders_alone() {
    let (server, app, _) = open_app(&[("ANON_RIOT_CALLS_PER_2MIN", "2")]).await;
    let (st, v) = get(&app, "/v1/profile/Joueur%200/EUW", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(v["error"], "rate_limited");
    let riot_calls = |all: Vec<wiremock::Request>| {
        all.iter()
            .filter(|r| r.url.path().starts_with("/riot/") || r.url.path().starts_with("/lol/"))
            .count()
    };
    let spent = riot_calls(server.received_requests().await.unwrap());
    assert!(spent <= 2, "{spent}");
    // Nothing more reaches Riot once the budget is gone, on any route.
    let (st, _) = get(&app, "/v1/live/abc", None).await;
    assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(riot_calls(server.received_requests().await.unwrap()), spent);
    let (st, _) = get(&app, "/v1/profile/Joueur%200/EUW", Some("s")).await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn keyless_callers_import_a_season_and_cancel_it_within_daily_caps() {
    let (_, app, repo) = open_app(&[
        ("ANON_NEW_SEASONS_PER_DAY", "2"),
        ("ANON_CANCELS_PER_DAY", "1"),
    ])
    .await;
    for puuid in ["a", "b"] {
        let uri = format!("/v1/season/{puuid}/import");
        let (st, _, v) = send(&app, "POST", &uri, &[]).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(v["state"], "listing");
    }
    // The day's new accounts are used up; one already followed still is.
    let (_, _, v) = send(&app, "POST", "/v1/season/c/import", &[]).await;
    assert_eq!(v["state"], "throttled");
    assert!(repo.season_progress("c").unwrap().is_none());
    let (_, _, v) = send(&app, "POST", "/v1/season/a/import", &[]).await;
    assert_eq!(v["state"], "listing");
    let (_, v) = get(&app, "/v1/season/a", None).await;
    assert_eq!(v["import"]["state"], "listing");

    let (st, _, v) = send(&app, "DELETE", "/v1/season/a/import", &[]).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["state"], "not_requested");
    let (st, _, v) = send(&app, "DELETE", "/v1/season/b/import", &[]).await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(v["error"], "rate_limited");
    assert!(repo.season_progress("b").unwrap().is_some());

    // Key holders have no such cap.
    let key = [("x-hpl-key", "s")];
    let (_, _, v) = send(&app, "POST", "/v1/season/c/import", &key).await;
    assert_eq!(v["state"], "listing");
    let (st, ..) = send(&app, "DELETE", "/v1/season/b/import", &key).await;
    assert_eq!(st, StatusCode::OK);
}

/// The puuid of any Riot ID is one keyless call away: by default, only a key
/// holder may drop an import.
#[tokio::test]
async fn by_default_only_key_holders_cancel_an_import() {
    let (_, app, repo) = open_app(&[]).await;
    send(&app, "POST", "/v1/season/a/import", &[]).await;
    let (st, ..) = send(&app, "DELETE", "/v1/season/a/import", &[]).await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert!(repo.season_progress("a").unwrap().is_some());
    let key = [("x-hpl-key", "s")];
    let (st, _, v) = send(&app, "DELETE", "/v1/season/a/import", &key).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["state"], "not_requested");
}

#[tokio::test]
async fn keyless_imports_leave_a_quarter_of_the_places_to_key_holders() {
    let (_, app, _) = open_app(&[("SEASON_MAX_PLAYERS", "4")]).await;
    let mut states = Vec::new();
    for puuid in ["a", "b", "c", "d"] {
        let uri = format!("/v1/season/{puuid}/import");
        states.push(send(&app, "POST", &uri, &[]).await.2["state"].clone());
    }
    assert_eq!(states, ["listing", "listing", "listing", "full"]);
    let (_, _, v) = send(&app, "POST", "/v1/season/d/import", &[("x-hpl-key", "s")]).await;
    assert_eq!(v["state"], "listing");
}

#[tokio::test]
async fn keyless_callers_add_only_a_few_players_to_the_lp_tracking() {
    let (_, app, repo) = open_app(&[("ANON_NEW_TRACKED_PER_DAY", "0")]).await;
    let (st, v) = get(&app, "/v1/profile/Joueur%200/EUW", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert!(repo.tracked_since(0).unwrap().is_empty());
    let puuid = v["puuid"].as_str().unwrap().to_string();
    assert!(repo.lp_history(&puuid).unwrap().is_empty());

    let (_, app, repo) = open_app(&[("ANON_NEW_TRACKED_PER_DAY", "1")]).await;
    get(&app, "/v1/profile/Joueur%200/EUW", None).await;
    assert_eq!(repo.tracked_since(0).unwrap().len(), 1);
}

#[tokio::test]
async fn only_the_rotation_route_is_off_the_keyless_riot_budget() {
    let (server, app, _) = open_app(&[("ANON_RIOT_CALLS_PER_2MIN", "0")]).await;
    Mock::given(method("GET"))
        .and(path("/lol/platform/v3/champion-rotations"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "freeChampionIds": [1], "freeChampionIdsForNewPlayers": [2],
            "maxNewPlayerLevel": 10
        })))
        .mount(server)
        .await;
    assert_eq!(get(&app, "/v1/rotation", None).await.0, StatusCode::OK);
    // A player id spelled like the route gets no exemption.
    for uri in ["/v1/live/rotation", "/v1/history/rotation"] {
        let (st, v) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE, "{uri} {v}");
    }
}

/// Status, headers and raw bytes of a GET with `headers`.
async fn fetch(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let mut req = Request::builder().uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let (parts, body) = res.into_parts();
    let bytes = body.collect().await.unwrap().to_bytes();
    (parts.status, parts.headers, bytes.to_vec())
}

#[tokio::test]
async fn large_answers_are_compressed_when_the_client_accepts_it() {
    let app = app_with("26.10.1", &[], 1, |r| {
        for champ in 1..=40 {
            seed(r, "26.10", champ, Role::Mid, 3);
        }
    })
    .await;
    let (st, headers, plain) = fetch(&app, "/v1/tierlist", &[]).await;
    assert_eq!(st, StatusCode::OK);
    assert!(plain.len() > 1024, "{}", plain.len());
    assert!(headers.get("content-encoding").is_none());
    for encoding in ["gzip", "br"] {
        let (st, headers, small) =
            fetch(&app, "/v1/tierlist", &[("accept-encoding", encoding)]).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(headers["content-encoding"], encoding);
        assert!(small.len() * 2 < plain.len(), "{encoding} {}", small.len());
    }
    // Not worth it on a few bytes.
    let (_, headers, _) = fetch(&app, "/v1/stats/abc", &[("accept-encoding", "br")]).await;
    assert!(headers.get("content-encoding").is_none());
}

#[tokio::test]
async fn an_unchanged_answer_is_not_sent_again() {
    let app = app_with("26.10.1", &["s"], 1, |r| {
        seed(r, "26.10", 103, Role::Mid, 3)
    })
    .await;
    let key = ("x-hpl-key", "s");
    let uri = "/v1/stats/103?role=mid";
    let (st, headers, body) = fetch(&app, uri, &[key]).await;
    assert_eq!(st, StatusCode::OK);
    assert!(!body.is_empty());
    assert_eq!(headers["cache-control"], "private, no-cache");
    let tag = headers["etag"].to_str().unwrap().to_string();
    assert!(tag.starts_with("W/\""), "{tag}");

    // The same answer, compressed or not, keeps its tag.
    let (_, again, _) = fetch(&app, uri, &[key, ("accept-encoding", "gzip")]).await;
    assert_eq!(again["etag"].to_str().unwrap(), tag);

    for sent in [tag.clone(), format!("\"old\", {tag}"), tag[2..].to_string()] {
        let (st, headers, body) = fetch(&app, uri, &[key, ("if-none-match", &sent)]).await;
        assert_eq!(st, StatusCode::NOT_MODIFIED, "{sent}");
        assert!(body.is_empty());
        assert_eq!(headers["etag"].to_str().unwrap(), tag);
    }
    let (st, _, _) = fetch(&app, uri, &[key, ("if-none-match", "W/\"old\"")]).await;
    assert_eq!(st, StatusCode::OK);
    // The tag opens nothing: without the key it is still refused.
    let (st, headers, _) = fetch(&app, uri, &[("if-none-match", &tag)]).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert!(headers.get("etag").is_none());
}

/// `games` duels mid `patch`/`tier`: `candidate` beats champion 1 `wins` times.
fn duels(r: &Repo, patch: &str, tier: Tier, candidate: u32, games: usize, wins: usize) {
    for i in 0..games {
        let id = format!("C-{patch}-{}-{candidate}-{i}", tier.as_riot());
        let mut theirs = build(patch, 1, Role::Mid, 0);
        theirs.match_id = id.clone();
        theirs.win = i >= wins;
        let mut mine = build(patch, candidate, Role::Mid, 0);
        mine.match_id = id.clone();
        mine.win = i < wins;
        r.insert_match(&id, patch, tier, 1, &[theirs, mine], &[])
            .unwrap();
    }
}

#[tokio::test]
async fn counters_give_the_first_step_reaching_fifty_games_per_duel() {
    let app = app_with("26.10.1", &[], 4, |r| {
        // 2: enough in the bracket. Its lower-rank games must not count.
        duels(r, "26.10", Tier::Diamond, 2, 60, 40);
        duels(r, "26.10", Tier::Gold, 2, 100, 0);
        // 3: enough only with every rank.
        duels(r, "26.10", Tier::Diamond, 3, 30, 20);
        duels(r, "26.10", Tier::Gold, 3, 30, 10);
        // 4: enough only with the previous patch, unfavourable.
        duels(r, "26.10", Tier::Gold, 4, 20, 5);
        duels(r, "26.9", Tier::Diamond, 4, 40, 10);
        // 5: never enough; 26.8 is two patches old.
        duels(r, "26.9", Tier::Diamond, 5, 49, 49);
        duels(r, "26.8", Tier::Diamond, 5, 90, 90);
    })
    .await;
    let (st, v) = get(&app, "/v1/champion/1/counters?role=mid", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["championId"], 1);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["previousPatch"], "26.9");
    assert_eq!(v["bracket"], "DIAMOND");
    let got: Vec<_> = v["duels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| {
            (
                d["championId"].as_u64().unwrap(),
                d["step"].as_str().unwrap().to_string(),
                d["games"].as_u64().unwrap(),
                d["wins"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        got,
        [
            (2, "tier".to_string(), 60, 40),
            (3, "allRanks".to_string(), 60, 30),
            (4, "twoPatches".to_string(), 60, 15),
        ]
    );
    // Every rank from the start: the first step is already "all ranks".
    let (_, v) = get(&app, "/v1/champion/1/counters?role=mid&tier=ALL", None).await;
    assert_eq!(v["duels"][0]["step"], "allRanks");
    // No duel is an answer, not an error: the screen says so.
    let (st, v) = get(&app, "/v1/champion/1/counters?role=top", None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(v["duels"].as_array().unwrap().is_empty());
    for bad in [
        "/v1/champion/x/counters?role=mid",
        "/v1/champion/1/counters",
        "/v1/champion/1/counters?role=zz",
        "/v1/champion/1/counters?role=mid&tier=IRON",
    ] {
        let (st, _) = get(&app, bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn counters_without_any_game_are_not_found() {
    let app = app_with("26.10.1", &[], 4, |_| {}).await;
    let (st, _) = get(&app, "/v1/champion/1/counters?role=mid", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

fn widened_seed(r: &Repo) {
    duels(r, "26.10", Tier::Diamond, 2, 60, 40);
    duels(r, "26.10", Tier::Gold, 2, 100, 0);
    duels(r, "26.10", Tier::Diamond, 3, 30, 20);
    duels(r, "26.10", Tier::Gold, 3, 30, 10);
    duels(r, "26.10", Tier::Gold, 4, 20, 5);
    duels(r, "26.9", Tier::Diamond, 4, 40, 10);
    // 49 games even with both patches; 50 exactly with every rank.
    duels(r, "26.9", Tier::Diamond, 5, 49, 0);
    duels(r, "26.10", Tier::Diamond, 6, 49, 10);
    duels(r, "26.10", Tier::Gold, 6, 1, 0);
}

fn duel_rows(v: &Value, list: &str) -> Vec<(u64, u64, String)> {
    v[list]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| {
            (
                m["opponentId"].as_u64().unwrap(),
                m["games"].as_u64().unwrap(),
                m["step"].as_str().unwrap_or("-").to_string(),
            )
        })
        .collect()
}

#[tokio::test]
async fn matchups_widen_by_steps_only_when_asked() {
    let app = app_with("26.10.1", &[], 4, widened_seed).await;
    let (_, plain) = get(&app, "/v1/champion/1/matchups?role=mid", None).await;
    assert_eq!(duel_rows(&plain, "matchups"), [(2, 60, "-".to_string())]);
    assert!(plain["matchups"][0].get("step").is_none());
    assert_eq!(plain["games"], 139);

    let (st, v) = get(&app, "/v1/champion/1/matchups?role=mid&widen=1", None).await;
    assert_eq!(st, StatusCode::OK);
    let row = |id, games, step: &str| (id, games, step.to_string());
    assert_eq!(
        duel_rows(&v, "matchups"),
        [
            row(6, 50, "allRanks"),
            row(4, 60, "twoPatches"),
            row(3, 60, "allRanks"),
            row(2, 60, "tier"),
        ]
    );
    // Seen from champion 1: it won 40 of the 50 games against 6.
    assert!((v["matchups"][0]["winRate"].as_f64().unwrap() - 0.8).abs() < 1e-9);
    assert_eq!(
        duel_rows(&v, "best"),
        [row(6, 50, "allRanks"), row(4, 60, "twoPatches")]
    );
    assert_eq!(duel_rows(&v, "worst"), [row(2, 60, "tier")]);
    assert_eq!(v["games"], 139);
    assert_eq!(v["patch"], "26.10");

    // Asking once does not change what an old app gets.
    let (_, again) = get(&app, "/v1/champion/1/matchups?role=mid&widen=0", None).await;
    assert_eq!(again, plain);
    let (st, _) = get(&app, "/v1/champion/1/matchups?role=mid&widen=yes", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn widened_matchups_answer_without_any_game_in_the_bracket() {
    let app = app_with("26.10.1", &[], 4, |r| {
        duels(r, "26.10", Tier::Gold, 2, 60, 15);
    })
    .await;
    let (st, _) = get(&app, "/v1/champion/1/matchups", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, v) = get(&app, "/v1/champion/1/matchups?widen=1", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["role"], "mid");
    assert_eq!(v["games"], 0);
    assert_eq!(v["matchups"][0]["step"], "allRanks");
    let (st, _) = get(&app, "/v1/champion/777/matchups?widen=1", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

/// EUW and Korea side by side, each with one game of its own champion.
async fn two_regions(access: &[&str], korea: bool) -> Router {
    let server = MockServer::start().await;
    let (euw, _) = deps_env(&server, "26.14.1", access, 1, &[], |repo| {
        seed(repo, "26.14", 103, Role::Mid, 4);
    })
    .await;
    let (mut kr, _) = deps_env(&server, "26.14.1", access, 1, &[], |repo| {
        seed(repo, "26.14", 238, Role::Mid, 4);
    })
    .await;
    kr.cfg = Arc::new(kr.cfg.korea().unwrap());
    Box::leak(Box::new(server));
    router_with(euw, korea.then_some(kr))
}

/// Status, `x-hpl-region`, `ETag` and body of a GET.
async fn region_get(
    app: &Router,
    uri: &str,
    key: Option<&str>,
    tag: Option<&str>,
) -> (StatusCode, Option<String>, Option<String>, Value) {
    let mut req = Request::builder().uri(uri);
    if let Some(key) = key {
        req = req.header("x-hpl-key", key);
    }
    if let Some(tag) = tag {
        req = req.header("if-none-match", tag);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let header = |name: &str| {
        res.headers()
            .get(name)
            .map(|v| v.to_str().unwrap().to_string())
    };
    let (region, etag) = (header("x-hpl-region"), header("etag"));
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, region, etag, body)
}

#[tokio::test]
async fn each_region_answers_from_its_own_database() {
    let app = two_regions(&[], true).await;
    // No region and `euw` are the same answer, without the Korean mark.
    for uri in ["/v1/stats/103", "/v1/stats/103?region=euw"] {
        let (st, region, _, body) = region_get(&app, uri, None, None).await;
        assert_eq!((st, region), (StatusCode::OK, None), "{uri}");
        assert_eq!(body["championId"], 103);
    }
    let (st, ..) = region_get(&app, "/v1/stats/238", None, None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    // A route with a path parameter, in Korea.
    let (st, region, etag, body) = region_get(&app, "/v1/stats/238?region=kr", None, None).await;
    assert_eq!((st, region.as_deref()), (StatusCode::OK, Some("kr")));
    assert_eq!(body["championId"], 238);
    let (st, region, ..) = region_get(&app, "/v1/stats/103?region=kr", None, None).await;
    assert_eq!((st, region.as_deref()), (StatusCode::NOT_FOUND, Some("kr")));
    // An unchanged answer keeps its mark.
    let (st, region, ..) = region_get(&app, "/v1/stats/238?region=kr", None, etag.as_deref()).await;
    assert_eq!(
        (st, region.as_deref()),
        (StatusCode::NOT_MODIFIED, Some("kr"))
    );
}

#[tokio::test]
async fn the_region_of_meta_and_ladder_follows_the_request() {
    let app = two_regions(&[], true).await;
    for (query, expected) in [("", "euw1"), ("?region=kr", "kr")] {
        let (_, _, _, meta) = region_get(&app, &format!("/v1/meta{query}"), None, None).await;
        assert_eq!(meta["region"], expected);
    }
    for query in ["", "?region=euw", "?region=EUW1", "?region=kr"] {
        let (st, ..) = region_get(&app, &format!("/v1/leaderboard{query}"), None, None).await;
        assert_eq!(st, StatusCode::OK, "{query}");
    }
}

#[tokio::test]
async fn an_unknown_or_absent_region_never_falls_back_to_euw() {
    let app = two_regions(&[], true).await;
    let (st, ..) = region_get(&app, "/v1/stats/103?region=na1", None, None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let off = two_regions(&[], false).await;
    let (st, region, _, body) = region_get(&off, "/v1/stats/103?region=kr", None, None).await;
    assert_eq!((st, region), (StatusCode::SERVICE_UNAVAILABLE, None));
    assert_eq!(body["error"], "region_unavailable");
    let (st, ..) = region_get(&off, "/v1/stats/103", None, None).await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn korea_is_behind_the_same_access_key() {
    let app = two_regions(&["secret"], true).await;
    let (st, ..) = region_get(&app, "/v1/stats/238?region=kr", None, None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, ..) = region_get(&app, "/v1/stats/238?region=kr", Some("secret"), None).await;
    assert_eq!(st, StatusCode::OK);
}

/// The repository holding one game of the first listed account of `region`.
fn seed_pro(repo: &Repo, region: Region, champion: u32) {
    let roster = Roster::embedded(false);
    let account = roster.accounts.iter().find(|a| a.region == region).unwrap();
    repo.save_pro_account(&ProAccount {
        name: account.game_name.to_lowercase(),
        tag: account.tag_line.to_lowercase(),
        puuid: Some(format!("puuid-{}", region.param())),
        state: ProState::Resolved,
        checked_at_ms: 0,
        polled_at_ms: 0,
    })
    .unwrap();
    let build = ProBuild {
        champion_id: champion,
        role: Some(Role::Mid),
        played_at_ms: if region == Region::Kr { 2_000 } else { 1_000 },
        ..ProBuild::default()
    };
    repo.save_pro_game(&ProGameRow {
        match_id: "M_1",
        puuid: &format!("puuid-{}", region.param()),
        played_at_ms: build.played_at_ms as i64,
        champion_id: champion,
        role: Some("mid"),
        body: Some(serde_json::to_string(&build).unwrap()),
    })
    .unwrap();
}

#[tokio::test]
async fn pro_builds_join_both_regions_and_credit_the_source() {
    let server = MockServer::start().await;
    let (euw, _) = deps_env(&server, "26.14.1", &[], 1, &[], |repo| {
        seed_pro(repo, Region::Euw, 103);
    })
    .await;
    let (mut kr, _) = deps_env(&server, "26.14.1", &[], 1, &[], |repo| {
        seed_pro(repo, Region::Kr, 103);
    })
    .await;
    kr.cfg = Arc::new(kr.cfg.korea().unwrap());
    let app = router_with(euw, Some(kr));

    // The same answer whichever region the app is set to.
    for uri in ["/v1/pros/builds/103", "/v1/pros/builds/103?region=kr"] {
        let (st, _, _, v) = region_get(&app, uri, None, None).await;
        assert_eq!(st, StatusCode::OK, "{uri}");
        assert_eq!(v["source"]["name"], "Leaguepedia");
        assert_eq!(v["source"]["license"], "CC BY-SA 3.0");
        let games = v["games"].as_array().unwrap();
        assert_eq!(games.len(), 2, "{v}");
        assert_eq!(games[0]["region"], "kr");
        assert!(games[0]["player"].as_str().is_some_and(|p| !p.is_empty()));
        assert!(!v.to_string().contains("puuid"), "{v}");
    }
    let (_, _, _, v) = region_get(&app, "/v1/pros/builds/103?from=euw", None, None).await;
    assert_eq!(v["games"].as_array().unwrap().len(), 1);
    assert_eq!(v["games"][0]["region"], "euw");
    let (_, _, _, v) = region_get(&app, "/v1/pros/builds/103?role=top", None, None).await;
    assert!(v["games"].as_array().unwrap().is_empty());

    let (st, _, _, v) = region_get(&app, "/v1/pros", None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["source"]["name"], "Leaguepedia");
    let players = v["players"].as_array().unwrap();
    assert!(players.len() > 100);
    // The first account of each region may be the same player's.
    let games: u64 = players.iter().filter_map(|p| p["games"].as_u64()).sum();
    assert_eq!(games, 2);
    assert!(!v.to_string().contains("puuid"));

    for bad in [
        "/v1/pros/builds/0",
        "/v1/pros/builds/103?role=nope",
        "/v1/pros/builds/103?from=na",
        "/v1/pros/builds/103?limit=0",
        "/v1/pros/builds/103?limit=101",
    ] {
        let (st, ..) = region_get(&app, bad, None, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

/// `n` games on a lane, `wins` of them won.
fn seed_record(repo: &Repo, patch: &str, champ: u32, role: Role, n: usize, wins: usize) {
    for i in 0..n {
        let mut b = build(patch, champ, role, i);
        b.match_id = format!("ban-{}", b.match_id);
        b.win = i < wins;
        repo.insert_match(
            &b.match_id,
            patch,
            Tier::Diamond,
            1_700_000_000_000,
            std::slice::from_ref(&b),
            &[],
        )
        .unwrap();
    }
}

#[tokio::test]
async fn damage_mix_is_empty_then_gives_the_champions_played_enough() {
    use hpl_server::studio::{GameFigures, PlayerFigures};
    let app = app_with("26.10.1", &[], 1, |_| {}).await;
    let (st, v) = get(&app, "/v1/damage-mix", None).await;
    assert_eq!((st, v), (StatusCode::OK, json!({"champions": []})));
    let app = app_with("26.10.1", &[], 1, |r| {
        for i in 0..20 {
            let game = GameFigures {
                duration_s: 1800,
                players: vec![PlayerFigures {
                    champion_id: 103,
                    role: Role::Mid,
                    blue: None,
                    values: vec![],
                    damage: Some([1400, 16_900, 5200]),
                }],
            };
            r.insert_match_with_studio(&format!("D{i}"), "26.10", Tier::Gold, 1, &[], &[], &game)
                .unwrap();
        }
    })
    .await;
    let (_, v) = get(&app, "/v1/damage-mix", None).await;
    let mix = json!({"championId": 103, "physical": 1400, "magic": 16_900, "raw": 5200});
    assert_eq!(v, json!({"champions": [mix]}));
}

/// 250 matches in all: three mid laners with enough games, one with too few,
/// one top laner and a lone jungler.
fn seed_bans(repo: &Repo) {
    seed_record(repo, "26.10", 157, Role::Mid, 60, 60);
    seed_record(repo, "26.10", 238, Role::Mid, 60, 40);
    seed_record(repo, "26.10", 103, Role::Mid, 60, 30);
    seed_record(repo, "26.10", 99, Role::Mid, 10, 10);
    seed_record(repo, "26.10", 266, Role::Top, 60, 60);
}

fn ids(v: &Value) -> Vec<u64> {
    v["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["championId"].as_u64().unwrap())
        .collect()
}

#[tokio::test]
async fn bans_rank_opponents_by_winrate_over_half_times_pick_rate() {
    let app = app_with("26.10.1", &[], 1, seed_bans).await;
    let (st, v) = get(&app, "/v1/bans?roles=mid", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["roles"], json!(["mid"]));
    // Fewer than 50 games never counts, however low `MIN_GAMES` is.
    assert_eq!(v["minGames"], 50);
    assert_eq!(ids(&v), [157, 238, 103]);
    let first = &v["entries"][0];
    assert_eq!(first["games"], 60);
    assert_eq!(first["winRate"], 1.0);
    assert!((first["pickRate"].as_f64().unwrap() - 0.24).abs() < 1e-9);
    assert!((first["gain"].as_f64().unwrap() - 0.12).abs() < 1e-9);
}

#[tokio::test]
async fn bans_over_two_lanes_weigh_each_lane_equally() {
    let app = app_with("26.10.1", &[], 1, seed_bans).await;
    let (_, v) = get(&app, "/v1/bans?roles=mid,top,mid", None).await;
    assert_eq!(v["roles"], json!(["mid", "top"]));
    assert_eq!(ids(&v), [157, 266, 238, 103]);
    assert!((v["entries"][0]["gain"].as_f64().unwrap() - 0.06).abs() < 1e-9);
    // No lane given: all five.
    let (_, v) = get(&app, "/v1/bans", None).await;
    assert_eq!(v["roles"].as_array().unwrap().len(), 5);
    assert!((v["entries"][0]["gain"].as_f64().unwrap() - 0.024).abs() < 1e-9);
}

#[tokio::test]
async fn bans_are_never_a_single_choice_and_reject_an_unknown_lane() {
    let app = app_with("26.10.1", &[], 1, |r| {
        seed_bans(r);
        seed_record(r, "26.10", 64, Role::Jungle, 60, 45);
    })
    .await;
    let (st, v) = get(&app, "/v1/bans?roles=jungle", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(ids(&v), Vec::<u64>::new());
    let (st, _) = get(&app, "/v1/bans?roles=mid,nowhere", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn bans_fall_back_to_the_previous_patch_while_the_new_one_is_thin() {
    let app = app_with("26.10.1", &[], 1, |r| {
        seed_record(r, "26.9", 157, Role::Mid, 60, 50);
        seed_record(r, "26.9", 238, Role::Mid, 60, 40);
        seed_record(r, "26.10", 99, Role::Mid, 3, 3);
    })
    .await;
    let (_, v) = get(&app, "/v1/bans?roles=mid", None).await;
    assert_eq!(v["patch"], "26.9");
    assert_eq!(ids(&v), [157, 238]);
}

#[tokio::test]
async fn s_plus_is_only_sent_to_an_app_that_asks_for_it() {
    // An older app cannot read the grade: its whole list would fail.
    let app = app_with("26.10.1", &[], 20, |r| {
        seed(r, "26.10", 103, Role::Mid, 220);
        seed(r, "26.10", 238, Role::Mid, 40);
    })
    .await;
    let grades = |v: &Value| -> Vec<String> {
        v["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["grade"].as_str().unwrap().to_string())
            .collect()
    };
    let (_, old) = get(&app, "/v1/tierlist?role=mid", None).await;
    assert!(!grades(&old).contains(&"S+".to_string()), "{old}");
    let (st, new) = get(&app, "/v1/tierlist?role=mid&splus=1", None).await;
    assert_eq!(st, StatusCode::OK, "{new}");
    assert_eq!(grades(&new)[0], "S+", "{new}");
    let (st, _) = get(&app, "/v1/tierlist?splus=yes", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_role_filtered_list_still_measures_the_lane_share() {
    let app = app_with("26.10.1", &[], 20, |r| {
        seed(r, "26.10", 103, Role::Mid, 200);
        seed(r, "26.10", 103, Role::Support, 24);
        seed(r, "26.10", 64, Role::Support, 100);
    })
    .await;
    let (_, v) = get(&app, "/v1/tierlist?role=support", None).await;
    assert_eq!(ids(&v), [64], "{v}");
}

/// Six ladder players; p0, p1 and p4 have stored games, p4 is a listed pro.
fn seed_ladder_games(r: &Repo) {
    use hpl_server::db::{LadderRow, ProAccount, ProState};
    use hpl_server::otp::ApexPlayer;
    let rows: Vec<LadderRow> = (0..6u32)
        .map(|i| LadderRow {
            puuid: format!("p{i}"),
            tier: Tier::Challenger,
            lp: 1000 - i * 10,
            wins: 60,
            losses: 40,
        })
        .collect();
    r.replace_ladder_tier(
        hpl_shared::LadderQueue::Solo,
        Tier::Challenger,
        &rows,
        5_000,
        0,
    )
    .unwrap();
    for i in 0..3 {
        let player = |puuid: &str, champion_id, role| ApexPlayer {
            puuid: puuid.into(),
            champion_id,
            role: Some(role),
            win: true,
            kills: Some(6),
            deaths: Some(2),
            assists: Some(4),
            name: None,
        };
        r.insert_crawled_match(
            &format!("apex-{i}"),
            "26.10",
            Tier::Challenger,
            1_700_000_000_000,
            &[],
            &[],
            &Default::default(),
            &[
                player("p0", if i == 0 { 64 } else { 103 }, Role::Mid),
                player("p1", 222, Role::Adc),
                player("p4", 238, Role::Mid),
            ],
        )
        .unwrap();
    }
    r.save_pro_account(&ProAccount {
        name: "inconnu".into(),
        tag: "euw".into(),
        puuid: Some("p4".into()),
        state: ProState::Resolved,
        checked_at_ms: 1,
        polled_at_ms: 1,
    })
    .unwrap();
}

fn puuids(v: &Value) -> Vec<String> {
    ["podium", "entries"]
        .iter()
        .flat_map(|k| v[*k].as_array().unwrap().clone())
        .map(|e| e["puuid"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn leaderboard_columns_come_from_the_stored_apex_games() {
    let app = app_with("26.10.1", &[], 10, seed_ladder_games).await;
    let (st, v) = get(&app, "/v1/leaderboard", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let first = &v["podium"][0];
    assert_eq!(first["mainRole"], "mid");
    assert_eq!(first["topChampions"], json!([103, 64]));
    assert_eq!(first["kda"], 5.0);
    assert!(v["podium"][2]["mainRole"].is_null());
    assert_eq!(v["roleFilterAvailable"], true);
    assert_eq!(v["roleKnown"], 3);
    assert_eq!(v["proAvailable"], true);
    assert_eq!(v["podium"][0]["pro"], false);
    assert_eq!(v["matched"], 6);
}

#[tokio::test]
async fn leaderboard_filters_by_lane_and_by_pro_keeping_the_official_place() {
    let app = app_with("26.10.1", &[], 10, seed_ladder_games).await;
    let (_, v) = get(&app, "/v1/leaderboard?role=mid", None).await;
    assert_eq!(puuids(&v), ["p0", "p4"]);
    assert_eq!(v["podium"][1]["rank"], 5);
    assert_eq!((&v["total"], &v["matched"]), (&json!(6), &json!(2)));
    let (_, v) = get(&app, "/v1/leaderboard?pro=1", None).await;
    assert_eq!(puuids(&v), ["p4"]);
    assert_eq!(v["podium"][0]["pro"], true);
    let (_, v) = get(&app, "/v1/leaderboard?pro=1&role=adc", None).await;
    assert_eq!(puuids(&v), Vec::<String>::new());
    // Flex has no stored apex games: no lane filter is offered or applied.
    let (_, v) = get(&app, "/v1/leaderboard?queue=flex&role=mid", None).await;
    assert_eq!(v["roleFilterAvailable"], false);
    let (st, _) = get(&app, "/v1/leaderboard?pro=oui", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

/// 40 games of champion 103 in mid: in 30 of them against champion 238, with
/// other starting items; 10 against 99.
fn seed_matchups(r: &Repo) {
    for i in 0..40usize {
        let against = if i < 30 { 238 } else { 99 };
        let mut mine = build("26.10", 103, Role::Mid, i);
        mine.match_id = format!("vs-{i}");
        // Every game against 99 is won: the two pools differ.
        mine.win = against == 99 || i % 2 == 0;
        if against == 238 {
            mine.start_items = vec![1054];
        }
        let mut theirs = build("26.10", against, Role::Mid, i);
        theirs.match_id = mine.match_id.clone();
        theirs.win = !mine.win;
        r.insert_match(
            &mine.match_id.clone(),
            "26.10",
            Tier::Diamond,
            1_700_000_000_000,
            &[mine, theirs],
            &[],
        )
        .unwrap();
    }
}

#[tokio::test]
async fn stats_give_the_build_against_the_lane_opponent() {
    let app = app_with("26.10.1", &[], 10, seed_matchups).await;
    let (st, all) = get(&app, "/v1/stats/103?role=mid", None).await;
    assert_eq!(st, StatusCode::OK, "{all}");
    assert!(all.get("versus").is_none_or(Value::is_null));
    // 222 has no game in mid: the opponent is the listed one who plays it.
    let (st, v) = get(&app, "/v1/stats/103?role=mid&vs=222,238", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["versus"]["championId"], 238);
    assert_eq!(v["versus"]["games"], 30);
    assert_eq!(v["startItems"]["value"], json!([1054]));
    // The baseline is that of the games the build comes from.
    assert_eq!(all["coreBaseline"], json!(0.625));
    assert_eq!(v["coreBaseline"], json!(0.5));
    // The champion's own figures stay those of all its games.
    for field in ["games", "winRate", "pickRate", "banRate"] {
        assert_eq!(v[field], all[field], "{field}");
    }
    // Too few games against it, or no lane opponent: the usual build.
    for q in ["vs=99", "vs=222", "vs=238"] {
        let role = if q == "vs=238" { "" } else { "role=mid&" };
        let (st, got) = get(&app, &format!("/v1/stats/103?{role}{q}"), None).await;
        assert_eq!(st, StatusCode::OK, "{q} {got}");
        assert!(got.get("versus").is_none_or(Value::is_null), "{q}");
    }
    for bad in ["vs=x", "vs=1,2,3,4,5,6", "vs=0"] {
        let (st, _) = get(&app, &format!("/v1/stats/103?role=mid&{bad}"), None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn the_opponent_named_by_the_player_need_not_be_in_his_usual_lane() {
    let app = app_with("26.10.1", &[], 10, |r| {
        seed_matchups(r);
        // 238 is mostly a jungler here.
        for i in 0..60usize {
            let mut b = build("26.10", 238, Role::Jungle, i);
            b.match_id = format!("jungle-{i}");
            r.insert_match(
                &b.match_id.clone(),
                "26.10",
                Tier::Diamond,
                1_700_000_000_000,
                &[b],
                &[],
            )
            .unwrap();
        }
    })
    .await;
    let (_, v) = get(&app, "/v1/stats/103?role=mid&vs=238", None).await;
    assert!(v.get("versus").is_none_or(Value::is_null));
    let (st, v) = get(&app, "/v1/stats/103?role=mid&vs=238&chosen=1", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["versus"]["championId"], 238);
    assert_eq!(v["startItems"]["value"], json!([1054]));
    // Too few games, or several names: the usual rule.
    for q in ["vs=99", "vs=222", "vs=222,238"] {
        let (_, v) = get(&app, &format!("/v1/stats/103?role=mid&{q}&chosen=1"), None).await;
        assert!(v.get("versus").is_none_or(Value::is_null), "{q}");
    }
}

/// Champion 64 in jungle: two games on the blue side, one on the red side, the
/// last one on the previous patch.
fn seed_sides(r: &Repo) {
    for (id, patch, team, kills, won) in [
        ("s-1", "26.10", 100, 6, true),
        ("s-2", "26.10", 100, 2, false),
        ("s-3", "26.10", 200, 10, true),
        ("s-4", "26.9", 200, 1, false),
    ] {
        let game = json!({"info": {"gameDuration": 1800, "participants": [{
            "participantId": 1, "championId": 64, "teamPosition": "JUNGLE", "teamId": team,
            "win": won, "kills": kills, "deaths": 2, "assists": 4, "objectivesStolen": 1,
            "gameEndedInSurrender": true, "gameEndedInEarlySurrender": false,
            "summoner1Id": 6, "summoner2Id": 1,
            "challenges": {"voidMonsterKill": 3, "riftHeraldTakedowns": 1}
        }]}});
        let figures = hpl_server::studio::figures(&game, &Value::Null);
        r.insert_crawled_match(
            id,
            patch,
            Tier::Diamond,
            1_700_000_000_000,
            &[build(patch, 64, Role::Jungle, 0)].map(|mut b| {
                b.match_id = id.into();
                b
            }),
            &[],
            &figures,
            &[],
        )
        .unwrap();
    }
}

#[tokio::test]
async fn studio_splits_the_sides_computes_kda_and_reads_a_chosen_patch() {
    let app = app_with("26.10.1", &[], 1, seed_sides).await;
    let (st, v) = get(&app, "/v1/studio?metric=kills", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let row = &v["rows"][0];
    assert_eq!((&row["games"], &row["value"]), (&json!(3), &json!(6.0)));
    assert_eq!(row["blue"], json!({"games": 2, "value": 4.0}));
    assert_eq!(row["red"], json!({"games": 1, "value": 10.0}));
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["patches"], json!(["26.10", "26.9"]));
    let (_, v) = get(&app, "/v1/studio?metric=kills&patch=26.9", None).await;
    assert_eq!(
        (&v["patch"], &v["rows"][0]["value"]),
        (&json!("26.9"), &json!(1.0))
    );
    // (kills + assists) / deaths, on the same games.
    let (_, v) = get(&app, "/v1/studio?metric=kda", None).await;
    assert_eq!(v["rows"][0]["value"], 5.0);
    assert_eq!(v["rows"][0]["blue"]["value"], 4.0);
    for (metric, value) in [
        ("objectives_stolen", 1.0),
        ("void_grubs", 3.0),
        ("heralds", 1.0),
        ("ghost_cleanse", 1.0),
        ("surrender_win", 2.0 / 3.0),
        ("surrender_loss", 1.0 / 3.0),
    ] {
        let (_, v) = get(&app, &format!("/v1/studio?metric={metric}"), None).await;
        let got = v["rows"][0]["value"].as_f64().unwrap_or(-1.0);
        assert!((got - value).abs() < 1e-9, "{metric}: {v}");
    }
}

/// Three games of 26.10 (two at 14 h UTC in Diamond, one at 3 h in Gold),
/// champion 64 banned twice, and nine ladder icons.
fn seed_overview(r: &Repo) {
    const HOUR: i64 = 3_600_000;
    for (id, tier, hour, bans) in [
        ("o-1", Tier::Diamond, 14, vec![64u32, 11]),
        ("o-2", Tier::Diamond, 14, vec![64]),
        ("o-3", Tier::Gold, 3, vec![]),
    ] {
        let mut row = build("26.10", 103, Role::Mid, 0);
        row.match_id = id.into();
        r.insert_match(
            id,
            "26.10",
            tier,
            480_000 * HOUR + hour * HOUR,
            &[row],
            &bans,
        )
        .unwrap();
    }
    for i in 0..9 {
        let puuid = format!("icon-{i}");
        r.save_ladder_name(&puuid, "nom", "tag", 1).unwrap();
        r.save_ladder_icon(&puuid, if i < 5 { 29 } else { 7 }, 1)
            .unwrap();
    }
}

#[tokio::test]
async fn studio_overview_reads_ranks_bans_hours_and_icons_from_the_stored_games() {
    let app = app_with("26.10.1", &[], 1, seed_overview).await;
    let (st, v) = get(&app, "/v1/studio/overview", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!((&v["patch"], &v["matches"]), (&json!("26.10"), &json!(3)));
    assert_eq!(
        v["ranks"],
        json!([{"tier": "GOLD", "games": 1}, {"tier": "DIAMOND", "games": 2}])
    );
    assert_eq!(
        v["bans"],
        json!([{"championId": 64, "bans": 2}, {"championId": 11, "bans": 1}])
    );
    let hours = v["hours"].as_array().unwrap();
    assert_eq!(hours.len(), 24);
    assert_eq!((&hours[14], &hours[3]), (&json!(2), &json!(1)));
    // An icon held by fewer than five players is not shown.
    assert_eq!(v["icons"], json!([{"iconId": 29, "players": 5}]));
    assert_eq!(v["iconPlayers"], 9);
}

#[tokio::test]
async fn duo_answers_for_the_pairs_asked() {
    let app = app_with("26.10.1", &[], 10, |r| {
        for (ally, wins) in [(64u32, 45usize), (11, 15)] {
            for i in 0..60usize {
                let mut mid = build("26.10", 103, Role::Mid, i);
                mid.match_id = format!("duo-{ally}-{i}");
                mid.win = i < wins;
                let mut jungle = build("26.10", ally, Role::Jungle, i);
                jungle.match_id = mid.match_id.clone();
                jungle.win = mid.win;
                let id = mid.match_id.clone();
                r.insert_match(
                    &id,
                    "26.10",
                    Tier::Diamond,
                    1_700_000_000_000,
                    &[mid, jungle],
                    &[],
                )
                .unwrap();
            }
        }
    })
    .await;
    let route = "/v1/duo?first=mid&second=jungle";
    let (_, all) = get(&app, route, None).await;
    assert_eq!(all["pairs"].as_array().map(Vec::len), Some(2), "{all}");
    let (st, one) = get(&app, &format!("{route}&only=103-11,103-999"), None).await;
    assert_eq!(st, StatusCode::OK, "{one}");
    assert_eq!(one["pairs"].as_array().map(Vec::len), Some(1));
    assert_eq!(one["pairs"][0]["second"], 11);
    // Asking for some pairs, or an unknown patch, leaves the others as they were.
    assert_eq!(get(&app, route, None).await.1, all);
    let unknown = format!("{route}&patch=1.1");
    assert_eq!(get(&app, &unknown, None).await.1, all);
    for bad in [
        "only=103",
        "only=103-0",
        "only=a-1",
        "only=1-2,1-3,1-4,1-5,1-6,1-7",
    ] {
        let (st, _) = get(&app, &format!("{route}&{bad}"), None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn status_needs_a_key_even_with_open_access() {
    let server = MockServer::start().await;
    let (mut deps, _) = deps_env(
        &server,
        "16.1.1",
        &["secret"],
        100,
        &[("OPEN_ACCESS", "true")],
        |_| {},
    )
    .await;
    let health = Arc::new(hpl_server::ops::RegionHealth::default());
    health.backup_failed(0, "disque".into());
    deps.health = health;
    deps.limiter.note_answer(403);
    let app = router(deps);
    for key in [None, Some("faux")] {
        let (code, body) = get(&app, "/v1/status", key).await;
        assert_eq!(code, StatusCode::UNAUTHORIZED, "{body}");
    }
    let (code, body) = get(&app, "/v1/status", Some("secret")).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(body["alerts"][0]["kind"], "riot_key_refused");
    assert_eq!(body["alerts"][0]["region"], "euw");
    assert_eq!(body["alerts"][1]["kind"], "backup_failed");
    assert_eq!(body["alerts"][1]["since"], "1970-01-01T00:00:00Z");
    assert_eq!(body["regions"][0]["backupError"], "disque");
    // The app is told too, keyless callers included.
    for key in [None, Some("secret")] {
        let (_, meta) = get(&app, "/v1/meta", key).await;
        assert_eq!(
            meta["crawler"]["alerts"],
            json!(["riot_key_refused", "backup_failed"])
        );
    }
}

const PC: &str = "0000000000000000000000000000000000000000000000000000000000000001";
const COLLEAGUE: &str = "0000000000000000000000000000000000000000000000000000000000000002";

async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    device: Option<&str>,
    key: Option<&str>,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(d) = device {
        req = req
            .header("x-hpl-device", d)
            .header("x-hpl-device-name", "pc");
    }
    if let Some(k) = key {
        req = req.header("x-hpl-key", k);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn gated(mode: &str) -> (Router, Arc<Repo>) {
    let server = MockServer::start().await;
    let env = [("OPEN_ACCESS", "true"), ("DEVICE_GATE", mode)];
    let (app, repo) = app_env(&server, "16.1.1", &["secret"], 100, &env, |_| {}).await;
    // The mock must outlive the router.
    std::mem::forget(server);
    (app, repo)
}

#[tokio::test]
async fn with_the_gate_off_nothing_is_recorded_or_refused() {
    let (app, repo) = gated("off").await;
    for device in [None, Some(PC)] {
        let (code, _) = call(&app, "GET", "/v1/meta", device, None).await;
        assert_eq!(code, StatusCode::OK);
    }
    let (_, me) = call(&app, "GET", "/v1/device", Some(PC), None).await;
    assert_eq!((&me["gate"], &me["status"]), (&json!("off"), &Value::Null));
    assert!(repo.devices().unwrap().is_empty());
}

#[tokio::test]
async fn observing_records_devices_and_blocks_nothing() {
    let (app, repo) = gated("observe").await;
    for device in [None, Some(PC)] {
        let (code, _) = call(&app, "GET", "/v1/meta", device, None).await;
        assert_eq!(code, StatusCode::OK);
    }
    let all = repo.devices().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].name, "pc");
    // Only the hash is stored.
    assert_eq!(all[0].hash.len(), 64);
    assert_ne!(all[0].hash, PC);
}

#[tokio::test]
async fn enforcing_waits_for_the_admin_who_approves_and_revokes() {
    let (app, repo) = gated("enforce").await;
    let meta = |d, k| call(&app, "GET", "/v1/meta", d, k);
    let (code, body) = meta(None, None).await;
    assert_eq!(
        (code, &body["error"]),
        (StatusCode::UNAUTHORIZED, &json!("device_required"))
    );
    let (code, body) = meta(Some(PC), None).await;
    assert_eq!(
        (code, &body["error"]),
        (StatusCode::UNAUTHORIZED, &json!("device_pending"))
    );
    // Too short to be a secret: as none.
    assert_eq!(meta(Some("abc"), None).await.1["error"], "device_required");
    // A key does not stand in for an approval; /health stays public.
    let (code, body) = meta(None, Some("secret")).await;
    assert_eq!(
        (code, &body["error"]),
        (StatusCode::UNAUTHORIZED, &json!("device_required"))
    );
    let (code, body) = meta(Some(PC), Some("secret")).await;
    assert_eq!(
        (code, &body["error"]),
        (StatusCode::UNAUTHORIZED, &json!("device_pending"))
    );
    assert_eq!(
        call(&app, "GET", "/health", None, None).await.0,
        StatusCode::OK
    );

    // The first administrator is made on the server, never over the network.
    let (_, me) = call(&app, "GET", "/v1/device", Some(PC), None).await;
    assert_eq!(
        (&me["status"], &me["admin"]),
        (&json!("pending"), &json!(false))
    );
    let admin_code = me["code"].as_str().unwrap().to_string();
    for key in [None, Some("secret")] {
        let (code, _) = call(&app, "GET", "/v1/devices", Some(PC), key).await;
        assert_eq!(code, StatusCode::FORBIDDEN);
    }
    repo.set_device(&admin_code, hpl_shared::DeviceStatus::Approved, Some(true))
        .unwrap()
        .unwrap();
    assert_eq!(meta(Some(PC), None).await.0, StatusCode::OK);

    let (_, other) = call(&app, "GET", "/v1/device", Some(COLLEAGUE), None).await;
    let other = other["code"].as_str().unwrap().to_string();
    let act = |what: &'static str, code: String, who: &'static str| {
        let app = app.clone();
        async move {
            let uri = format!("/v1/devices/{code}/{what}");
            call(&app, "POST", &uri, Some(who), None).await
        }
    };
    let (code, _) = act("approve", other.clone(), COLLEAGUE).await;
    assert_eq!(code, StatusCode::FORBIDDEN);
    let (code, list) = act("approve", other.clone(), PC).await;
    assert_eq!(code, StatusCode::OK, "{list}");
    assert_eq!(list["devices"].as_array().unwrap().len(), 2);
    // Those of key holders count: they too would be left outside.
    assert_eq!(list["oldAppRequests"], 3);
    assert_eq!(meta(Some(COLLEAGUE), None).await.0, StatusCode::OK);

    // An admin device cannot be revoked from the app.
    assert_eq!(
        act("revoke", admin_code, PC).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(act("revoke", other, PC).await.0, StatusCode::OK);
    // Revoked stays out, key or not.
    for key in [None, Some("secret")] {
        let (code, body) = meta(Some(COLLEAGUE), key).await;
        assert_eq!(
            (code, &body["error"]),
            (StatusCode::UNAUTHORIZED, &json!("device_revoked"))
        );
    }
    // Nor does another identity, or none, bring it back.
    for device in [None, Some("fedcba9876543210fedcba9876543210")] {
        assert_eq!(
            meta(device, Some("secret")).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
}

#[tokio::test]
async fn one_address_cannot_register_devices_without_end() {
    let (app, repo) = gated("observe").await;
    for i in 0..12 {
        let device = format!("{i:064}");
        let (code, _) = call(&app, "GET", "/v1/device", Some(&device), None).await;
        assert_eq!(code, StatusCode::OK);
    }
    assert_eq!(repo.devices().unwrap().len(), 5);
}

async fn post_report(app: &Router, key: Option<&str>, body: String) -> StatusCode {
    let mut req = Request::builder()
        .method("POST")
        .uri("/v1/reports")
        .header("content-type", "application/json");
    if let Some(k) = key {
        req = req.header("x-hpl-key", k);
    }
    app.clone()
        .oneshot(req.body(Body::from(body)).unwrap())
        .await
        .unwrap()
        .status()
}

async fn report_app(dir: &std::path::Path) -> Router {
    let server = MockServer::start().await;
    let dir = dir.to_string_lossy().into_owned();
    let (app, _) = app_env(
        &server,
        "26.10.1",
        &["sesame-ouvre"],
        10,
        &[("REPORTS_DIR", &dir)],
        |_| {},
    )
    .await;
    Box::leak(Box::new(server));
    app
}

fn stored(dir: &std::path::Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .map(|e| std::fs::read_to_string(e.unwrap().path()).unwrap())
                .collect()
        })
        .unwrap_or_default()
}

#[tokio::test]
async fn a_report_needs_the_key_and_is_written_filtered() {
    let dir = tempfile::tempdir().unwrap();
    let app = report_app(dir.path()).await;
    let body = json!({
        "kind": "manual",
        "version": "0.58.0",
        "description": r"Ça plante dans C:\Users\Jean\x, clé sesame-ouvre",
        "logs": "ERROR puuid=abcdef RGAPI-1111 Faker#KR1",
    })
    .to_string();
    assert_eq!(
        post_report(&app, None, body.clone()).await,
        StatusCode::UNAUTHORIZED
    );
    assert!(stored(dir.path()).is_empty());
    assert_eq!(
        post_report(&app, Some("sesame-ouvre"), body).await,
        StatusCode::NO_CONTENT
    );
    let files = stored(dir.path());
    assert_eq!(files.len(), 1);
    let text = &files[0];
    for secret in ["Jean", "sesame-ouvre", "abcdef", "RGAPI-1111", "Faker"] {
        assert!(!text.contains(secret), "{secret} : {text}");
    }
    let v: Value = serde_json::from_str(text).unwrap();
    assert_eq!(v["version"], "0.58.0");
    assert_eq!(v["kind"], "manual");
    assert!(v["receivedMs"].as_u64().unwrap() > 0);
}

#[tokio::test]
async fn reports_are_bounded_in_size_and_rate() {
    let dir = tempfile::tempdir().unwrap();
    let app = report_app(dir.path()).await;
    let key = Some("sesame-ouvre");
    let huge = json!({ "description": "x ".repeat(60_000) }).to_string();
    assert_eq!(
        post_report(&app, key, huge).await,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let long = json!({ "description": "é ".repeat(3_000), "logs": "l ".repeat(20_000) });
    assert_eq!(
        post_report(&app, key, long.to_string()).await,
        StatusCode::NO_CONTENT
    );
    let v: Value = serde_json::from_str(&stored(dir.path())[0]).unwrap();
    assert!(v["description"].as_str().unwrap().len() <= 2_000);
    assert!(v["logs"].as_str().unwrap().len() <= 32 * 1024);
    assert_eq!(
        post_report(&app, key, "{}".into()).await,
        StatusCode::BAD_REQUEST
    );
    let mut last = StatusCode::NO_CONTENT;
    for _ in 0..40 {
        last = post_report(&app, key, json!({"description": "a"}).to_string()).await;
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(stored(dir.path()).len(), 30);
}

#[tokio::test]
async fn reports_are_never_served_back() {
    let dir = tempfile::tempdir().unwrap();
    let app = report_app(dir.path()).await;
    let (status, _) = get(&app, "/v1/reports", Some("sesame-ouvre")).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
}

/// Champions that each make one tier list entry.
const LINEUP: [(u32, Role); 4] = [
    (103, Role::Mid),
    (266, Role::Top),
    (51, Role::Adc),
    (64, Role::Jungle),
];

/// `old` entries on 26.9 and `new` on 26.10, out of [`LINEUP`]. 26.10 always
/// holds a game, so that it is a known patch.
async fn patch_day(old: usize, new: usize) -> Router {
    app_with("26.10.1", &[], 4, move |r| {
        for (champ, role) in &LINEUP[..old] {
            seed(r, "26.9", *champ, *role, 8);
        }
        seed(r, "26.10", 99, Role::Support, 1);
        for (champ, role) in &LINEUP[..new] {
            seed(r, "26.10", *champ, *role, 8);
        }
    })
    .await
}

#[tokio::test]
async fn a_thin_new_patch_is_served_from_the_one_before_on_tierlist_and_home() {
    // (entries before, entries now, patch served)
    for (old, new, served) in [
        (4, 0, "26.9"),
        (4, 1, "26.9"),
        (4, 2, "26.10"),
        (4, 4, "26.10"),
        (0, 1, "26.10"),
    ] {
        let app = patch_day(old, new).await;
        for uri in ["/v1/tierlist", "/v1/home"] {
            let (st, v) = get(&app, uri, None).await;
            assert_eq!(st, StatusCode::OK, "{uri}: {v}");
            assert_eq!(v["patch"], served, "{uri} {old}/{new}");
            if uri == "/v1/tierlist" {
                assert_eq!(v["latestPatch"], "26.10", "{old}/{new}");
            }
            let previous = match served {
                "26.10" if old > 0 => json!("26.9"),
                _ => Value::Null,
            };
            assert_eq!(v["previousPatch"], previous, "{uri} {old}/{new}");
        }
    }
}

#[tokio::test]
async fn the_figures_served_for_a_thin_patch_are_all_of_that_patch() {
    let app = patch_day(4, 1).await;
    let (_, list) = get(&app, "/v1/tierlist", None).await;
    assert_eq!(list["matches"], 32);
    assert_eq!(list["entries"].as_array().unwrap().len(), 4);
    let (_, home) = get(&app, "/v1/home", None).await;
    assert_eq!(home["matches"], 32);
    assert_eq!(home["totalMatches"], 32);
    // One role alone follows the whole list: 26.10 has mid, yet 26.9 is served.
    for role in ["mid", "top"] {
        let (_, v) = get(&app, &format!("/v1/tierlist?role={role}"), None).await;
        assert_eq!(v["patch"], "26.9", "{role}");
        assert_eq!(v["entries"][0]["games"], 8, "{role}");
    }
    // Asked for: served as it is.
    let (_, v) = get(&app, "/v1/tierlist?patch=26.9", None).await;
    assert_eq!(v["latestPatch"], "26.10");
    let (_, v) = get(&app, "/v1/tierlist?days=7", None).await;
    assert!(v["latestPatch"].is_null());
    let (_, v) = get(&app, "/v1/tierlist?patch=26.10", None).await;
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["previousPatch"], "26.9");
    assert_eq!(v["entries"].as_array().unwrap().len(), 1);
}

/// `n` mid and jungle pairs, each seen often enough to be listed.
fn seed_pairs(r: &Repo, patch: &str, n: u32) {
    for pair in 0..n {
        for i in 0..50 {
            let mid = build(patch, 100 + pair, Role::Mid, i);
            let mut jungle = build(patch, 200 + pair, Role::Jungle, i);
            jungle.match_id = mid.match_id.clone();
            r.insert_match(
                &mid.match_id,
                patch,
                Tier::Diamond,
                1_700_000_000_000,
                &[mid.clone(), jungle],
                &[],
            )
            .unwrap();
        }
    }
}

#[tokio::test]
async fn duos_of_a_thin_new_patch_come_from_the_one_before() {
    for (new, served) in [(1, "26.9"), (2, "26.10"), (4, "26.10")] {
        let app = app_with("26.10.1", &[], 4, move |r| {
            seed_pairs(r, "26.9", 4);
            seed_pairs(r, "26.10", new);
        })
        .await;
        let uri = "/v1/duo?first=mid&second=jungle";
        let (st, v) = get(&app, uri, None).await;
        assert_eq!(st, StatusCode::OK, "{v}");
        assert_eq!(v["patch"], served, "{new} pairs");
        let (_, asked) = get(&app, &format!("{uri}&patch=26.10"), None).await;
        assert_eq!(asked["patch"], "26.10");
        assert_eq!(asked["pairs"].as_array().unwrap().len(), new as usize);
        // One pair asked: the patch is still chosen on the whole list.
        let (_, only) = get(&app, &format!("{uri}&only=100-200"), None).await;
        assert_eq!(only["patch"], served, "{new} pairs, only");
        assert_eq!(only["pairs"].as_array().unwrap().len(), 1);
    }
}

/// A body that never ends must not keep one of the few keyless turns.
#[tokio::test]
async fn stalled_bodies_are_cut_and_free_the_keyless_turns() {
    let (_, app, _) = open_app(&[]).await;
    tokio::time::pause();
    let stalled: Vec<_> = (0..16)
        .map(|_| {
            let body = Body::from_stream(futures_util::stream::pending::<
                Result<Vec<u8>, std::io::Error>,
            >());
            let req = Request::builder()
                .method("POST")
                .uri("/v1/reports")
                .header("content-type", "application/json")
                .body(body)
                .unwrap();
            tokio::spawn(app.clone().oneshot(req))
        })
        .collect();
    for call in stalled {
        let answered = tokio::time::timeout(std::time::Duration::from_secs(120), call).await;
        let res = answered.expect("cut").unwrap().unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }
    tokio::time::resume();
    assert_eq!(get(&app, "/v1/meta", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_new_patch_does_not_pick_the_role_from_a_few_games() {
    let app = app_with("26.10.1", &[], 10, |r| {
        seed(r, "26.10", 103, Role::Top, 1);
        seed(r, "26.9", 103, Role::Mid, 12);
    })
    .await;
    let (st, v) = get(&app, "/v1/stats/103", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!((&v["role"], &v["patch"]), (&json!("mid"), &json!("26.9")));
}

#[tokio::test]
async fn the_leaderboard_is_computed_once_per_minute_not_per_request() {
    use hpl_server::db::LadderRow;
    let server = MockServer::start().await;
    let (app, repo) = app_env(&server, "26.10.1", &[], 1, &[], |r| {
        let rows: Vec<LadderRow> = (0..6u32)
            .map(|i| LadderRow {
                puuid: format!("p{i}"),
                tier: Tier::Challenger,
                lp: 1000 - i * 10,
                wins: 20,
                losses: 10,
            })
            .collect();
        let solo = hpl_shared::LadderQueue::Solo;
        r.replace_ladder_tier(solo, Tier::Challenger, &rows, 5_000, 0)
            .unwrap();
        r.save_ladder_name("p0", "Premier", "EUW", 1).unwrap();
    })
    .await;
    let (st, first) = get(&app, "/v1/leaderboard", None).await;
    assert_eq!(st, StatusCode::OK);
    repo.save_ladder_name("p0", "Autre", "EUW", 2).unwrap();
    assert_eq!(get(&app, "/v1/leaderboard", None).await.1, first);
    // Other parameters are another answer, computed from the base.
    let other = get(&app, "/v1/leaderboard?limit=1", None).await.1;
    assert!(other.to_string().contains("Autre"), "{other}");
}

#[derive(Clone, Default)]
struct Log(Arc<std::sync::Mutex<Vec<u8>>>);

impl std::io::Write for Log {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A Riot outage must not write one warning per request.
#[tokio::test]
async fn a_failing_rotation_is_logged_once_not_at_every_request() {
    let app = app_with("26.10.1", &[], 1, |_| {}).await;
    let log = Log::default();
    let writer = log.clone();
    let _guard = tracing::subscriber::set_default(
        tracing_subscriber::fmt()
            .with_writer(move || writer.clone())
            .with_ansi(false)
            .with_max_level(tracing::Level::WARN)
            .finish(),
    );
    for _ in 0..5 {
        let (st, _) = get(&app, "/v1/rotation", None).await;
        assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);
    }
    let out = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert_eq!(out.matches("rotation gratuite").count(), 1, "{out}");
}
