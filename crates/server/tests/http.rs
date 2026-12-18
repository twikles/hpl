use std::sync::{Arc, RwLock};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use hpl_server::config::Config;
use hpl_server::db::Repo;
use hpl_server::ddragon::DDragon;
use hpl_server::http::{router, AppDeps, StatsService};
use hpl_server::types::BuildRow;
use hpl_shared::{CrawlerStatus, Role, Skill, Tier};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use wiremock::matchers::{method, path};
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
        skill_max_order: [Skill::Q, Skill::W, Skill::E],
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
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([version])))
        .mount(&server)
        .await;
    let repo = Arc::new(Repo::open(":memory:").unwrap());
    seed_fn(&repo);
    let ddragon = Arc::new(DDragon::new(Some(server.uri())));
    // The mock server must outlive the router.
    Box::leak(Box::new(server));
    let mut env = std::collections::HashMap::new();
    env.insert("RIOT_API_KEY".to_string(), "k".to_string());
    env.insert("ACCESS_KEYS".to_string(), access.join(","));
    env.insert("MIN_GAMES".to_string(), min_games.to_string());
    let cfg = Arc::new(Config::from_env_map(&env).unwrap());
    router(AppDeps {
        stats: Arc::new(StatsService::new(repo.clone(), ddragon.clone(), min_games)),
        repo,
        ddragon,
        crawler_status: Arc::new(RwLock::new(CrawlerStatus::Ok)),
        cfg,
    })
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
async fn meta_reports_patch_matches_and_crawler() {
    let app = app_with("26.10.1", &[], 10, |r| seed(r, "26.10", 103, Role::Mid, 4)).await;
    let (st, v) = get(&app, "/v1/meta", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["patch"], "26.10");
    assert_eq!(v["region"], "euw1");
    assert_eq!(v["totalMatches"], 4);
    assert_eq!(v["crawler"]["status"], "ok");
    assert_eq!(v["crawler"]["lastMatchAt"], "2023-11-14T22:13:20Z");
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
