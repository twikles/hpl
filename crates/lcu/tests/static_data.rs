//! StaticData against a wiremock Data Dragon (real I/O, real time).

use hpl_lcu::static_data::StaticData;
use hpl_shared::{ChampionStats, Rated, Role, RunePage, Skill};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn fixture(name: &str) -> serde_json::Value {
    let p = format!(
        "{}/tests/fixtures/ddragon/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

async fn ddragon() -> MockServer {
    let server = MockServer::start().await;
    let routes = [
        ("/api/versions.json", "versions.json"),
        ("/cdn/26.10.1/data/fr_FR/champion.json", "champion.json"),
        (
            "/cdn/26.10.1/data/fr_FR/runesReforged.json",
            "runesReforged.json",
        ),
        ("/cdn/26.10.1/data/fr_FR/item.json", "item.json"),
        ("/cdn/26.10.1/data/fr_FR/summoner.json", "summoner.json"),
    ];
    for (p, f) in routes {
        Mock::given(method("GET"))
            .and(path(p))
            .respond_with(ResponseTemplate::new(200).set_body_json(fixture(f)))
            .expect(1)
            .mount(&server)
            .await;
    }
    server
}

fn rated<T>(value: T) -> Rated<T> {
    Rated {
        value,
        games: 10,
        win_rate: 0.5,
    }
}

fn stats() -> ChampionStats {
    ChampionStats {
        champion_id: 103,
        role: Role::Mid,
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
        bracket: hpl_shared::Bracket::Diamond,
        bracket_max: None,
        rune_variants: vec![],
        core_variants: vec![],
        builds: Vec::new(),
        role_share: vec![],
        versus: None,
    }
}

#[tokio::test]
async fn loads_latest_version_in_french() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    assert_eq!(data.version, "26.10.1");
    assert_eq!(data.patch(), "26.10");
    assert_eq!(data.champion_name(103), "Ahri");
    assert_eq!(data.champion_name(62), "Wukong");
    assert_eq!(data.champion_name(9999), "Champion 9999");
}

#[tokio::test]
async fn labels_without_stats_have_name_and_image_only() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let l = data.labels_for(62, None);
    assert_eq!(l.champion_name, "Wukong");
    assert_eq!(
        l.champion_image,
        "https://ddragon.leagueoflegends.com/cdn/26.10.1/img/champion/MonkeyKing.png"
    );
    assert_eq!(
        l.champion_splash,
        "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/MonkeyKing_0.jpg"
    );
    assert!(l.rune_names.is_empty() && l.item_names.is_empty() && l.spell_names.is_empty());
    assert!(l.rune_icons.is_empty() && l.item_icons.is_empty() && l.spell_icons.is_empty());
}

#[tokio::test]
async fn labels_for_stats_carry_icon_urls_when_known() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let l = data.labels_for(103, Some(&stats()));
    let img = "https://ddragon.leagueoflegends.com/cdn";
    assert_eq!(
        l.rune_icons[&8112],
        format!("{img}/img/perk-images/Styles/Domination/Electrocute/Electrocute.png")
    );
    assert_eq!(
        l.rune_icons[&8100],
        format!("{img}/img/perk-images/Styles/7200_Domination.png")
    );
    // The fixture's Sorcery tree has no icons; shards never do.
    assert!(!l.rune_icons.contains_key(&8210));
    assert!(!l.rune_icons.contains_key(&5008));
    assert_eq!(
        l.item_icons[&6655],
        format!("{img}/26.10.1/img/item/6655.png")
    );
    assert_eq!(l.item_icons.len(), l.item_names.len());
    assert_eq!(
        l.spell_icons[&4],
        format!("{img}/26.10.1/img/spell/SummonerFlash.png")
    );
    assert_eq!(l.spell_icons.len(), 2);
}

#[tokio::test]
async fn labels_for_stats_are_french_and_limited_to_the_build() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let l = data.labels_for(103, Some(&stats()));
    assert_eq!(l.champion_name, "Ahri");
    assert_eq!(l.rune_names[&8100], "Domination");
    assert_eq!(l.rune_names[&8200], "Sorcellerie");
    assert_eq!(l.rune_names[&8112], "Électrocution");
    assert_eq!(l.rune_names[&8210], "Transcendance");
    assert_eq!(l.rune_names[&5008], "Force adaptative");
    assert_eq!(l.rune_names[&5001], "PV croissants");
    assert!(!l.rune_names.contains_key(&8214), "not in the build");
    assert_eq!(l.item_names[&1056], "Anneau de Doran");
    assert_eq!(l.item_names[&6655], "Tempête de Luden");
    assert_eq!(l.item_names[&3020], "Chaussures du sorcier");
    assert!(!l.item_names.contains_key(&1001), "not in the build");
    assert_eq!(l.item_names.len(), 6);
    assert_eq!(l.spell_names[&4], "Saut éclair");
    assert_eq!(l.spell_names[&14], "Embrasement");
    assert_eq!(l.spell_names.len(), 2);
}

#[tokio::test]
async fn shard_names_are_labelled_even_before_data_dragon_loads() {
    // The Rust side is the single source of shard names (the UI only falls
    // back to `#id`), so they must be there with empty static data too.
    let data = StaticData::default();
    let mut s = stats();
    s.runes.value.shard_ids = vec![5001, 5002, 5003, 5005, 5007, 5008, 5010, 5011, 5013];
    let l = data.labels_for(103, Some(&s));
    let expected = [
        (5001, "PV croissants"),
        (5002, "Armure"),
        (5003, "Résistance magique"),
        (5005, "Vitesse d'attaque"),
        (5007, "Accélération de compétence"),
        (5008, "Force adaptative"),
        (5010, "Vitesse de déplacement"),
        (5011, "PV"),
        (5013, "Ténacité et résistance aux ralentissements"),
    ];
    for (id, name) in expected {
        assert_eq!(
            l.rune_names.get(&id).map(String::as_str),
            Some(name),
            "{id}"
        );
    }
    assert_eq!(l.rune_names.len(), expected.len(), "only shards known");
}

#[tokio::test]
async fn unknown_champion_has_fallback_name_and_no_image() {
    let data = StaticData::default();
    let l = data.labels_for(5, None);
    assert_eq!(l.champion_name, "Champion 5");
    assert_eq!(l.champion_image, "");
    assert_eq!(l.champion_splash, "");
}

#[tokio::test]
async fn http_error_is_an_error() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    assert!(StaticData::load(Some(server.uri())).await.is_err());
}

#[tokio::test]
async fn catalog_lists_the_whole_game_with_image_urls() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let c = data.catalog();
    let img = "https://ddragon.leagueoflegends.com/cdn";
    assert_eq!(c.version, "26.10.1");
    assert_eq!(c.champion_names[&62], "Wukong");
    assert_eq!(
        c.champion_images[&62],
        format!("{img}/26.10.1/img/champion/MonkeyKing.png")
    );
    assert_eq!(
        c.item_icons[&6655],
        format!("{img}/26.10.1/img/item/6655.png")
    );
    assert_eq!(c.item_icons.len(), c.item_names.len());
    assert_eq!(
        c.spell_icons[&4],
        format!("{img}/26.10.1/img/spell/SummonerFlash.png")
    );
    assert_eq!(c.rune_names[&8200], "Sorcellerie");
    assert_eq!(
        c.rune_icons[&8100],
        format!("{img}/img/perk-images/Styles/7200_Domination.png")
    );
    // Data Dragon has no shard list, but it serves their icons.
    assert_eq!(
        c.rune_icons[&5008],
        format!("{img}/img/perk-images/StatMods/StatModsAdaptiveForceIcon.png")
    );
    // Before Data Dragon loads, the catalog is empty.
    assert_eq!(
        StaticData::default().catalog(),
        hpl_shared::Catalog::default()
    );
}

#[tokio::test]
async fn labels_name_the_alternative_builds_too() {
    let server = ddragon().await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let mut s = stats();
    let mut runes = s.runes.value.clone();
    runes.perk_ids = vec![8214];
    s.builds = vec![hpl_shared::BuildOption {
        runes,
        core: vec![1001],
        games: 10,
        win_rate: 0.5,
    }];
    let l = data.labels_for(103, Some(&s));
    assert!(l.item_names.contains_key(&1001), "alternative item");
    assert!(l.rune_names.contains_key(&8214), "alternative rune");
}

#[tokio::test]
async fn skins_of_a_champion_are_read_from_its_own_file() {
    let server = ddragon().await;
    Mock::given(method("GET"))
        .and(path("/cdn/26.10.1/data/fr_FR/champion/Ahri.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            serde_json::json!({"data": {"Ahri": {
                "skins": [{"num": 0, "name": "default"}, {"num": 1, "name": "Ahri dynastique"}]
            }}}),
        ))
        .expect(1)
        .mount(&server)
        .await;
    let data = StaticData::load(Some(server.uri())).await.unwrap();
    let skins = data.champion_skins(Some(server.uri()), 103).await.unwrap();
    assert_eq!(skins.len(), 1);
    assert_eq!(
        (skins[0].number, skins[0].name.as_str()),
        (1, "Ahri dynastique")
    );
    let unknown = data.champion_skins(Some(server.uri()), 9_999).await;
    assert!(unknown.unwrap().is_empty());
}
