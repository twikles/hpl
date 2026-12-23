//! Data Dragon kept on disk (wiremock).

use hpl_lcu::static_data::StaticData;
use hpl_shared::Language;
use wiremock::matchers::path;
use wiremock::{Mock, MockServer, ResponseTemplate};

async fn serve(server: &MockServer, version: &str, downloads: u64) {
    let json = |v: serde_json::Value| ResponseTemplate::new(200).set_body_json(v);
    Mock::given(path("/api/versions.json"))
        .respond_with(json(serde_json::json!([version])))
        .mount(server)
        .await;
    let champion =
        serde_json::json!({"data": {"Ahri": {"id": "Ahri", "key": "103", "name": "Ahri"}}});
    Mock::given(path(format!("/cdn/{version}/data/fr_FR/champion.json")))
        .respond_with(json(champion))
        .expect(downloads)
        .mount(server)
        .await;
    for file in ["runesReforged.json", "item.json", "summoner.json"] {
        Mock::given(path(format!("/cdn/{version}/data/fr_FR/{file}")))
            .respond_with(json(serde_json::json!({})))
            .mount(server)
            .await;
    }
}

#[tokio::test]
async fn the_list_is_downloaded_once_per_version() {
    let file = std::env::temp_dir().join(format!("hpl-ddragon-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&file);
    assert!(StaticData::cached(&file).is_none());

    let server = MockServer::start().await;
    serve(&server, "1.1.1", 1).await;
    for _ in 0..2 {
        let data = StaticData::load_keeping(Some(server.uri()), Some(&file))
            .await
            .unwrap();
        assert_eq!(data.version, "1.1.1");
    }
    assert_eq!(StaticData::cached(&file).unwrap().version, "1.1.1");

    server.reset().await;
    serve(&server, "1.2.1", 1).await;
    let data = StaticData::load_keeping(Some(server.uri()), Some(&file))
        .await
        .unwrap();
    assert_eq!(data.version, "1.2.1");

    std::fs::write(&file, b"{coupe").unwrap();
    assert!(StaticData::cached(&file).is_none());
    let _ = std::fs::remove_file(&file);
}

#[tokio::test]
async fn a_list_kept_in_another_language_is_downloaded_again() {
    let file = std::env::temp_dir().join(format!("hpl-ddragon-en-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let server = MockServer::start().await;
    serve(&server, "1.1.1", 1).await;
    let json = |v: serde_json::Value| ResponseTemplate::new(200).set_body_json(v);
    let champion = serde_json::json!({"data": {"MonkeyKing": {"id": "MonkeyKing", "key": "62", "name": "Wukong"}}});
    Mock::given(path("/cdn/1.1.1/data/en_US/champion.json"))
        .respond_with(json(champion))
        .expect(1)
        .mount(&server)
        .await;
    for name in ["runesReforged.json", "item.json", "summoner.json"] {
        Mock::given(path(format!("/cdn/1.1.1/data/en_US/{name}")))
            .respond_with(json(serde_json::json!({})))
            .mount(&server)
            .await;
    }
    let fr = StaticData::load_keeping(Some(server.uri()), Some(&file))
        .await
        .unwrap();
    assert_eq!(fr.champion_name(103), "Ahri");
    assert!(StaticData::cached_in(&file, Language::En).is_none());
    for _ in 0..2 {
        let en = StaticData::load_in(Some(server.uri()), Some(&file), Language::En)
            .await
            .unwrap();
        assert_eq!(en.champion_name(62), "Wukong");
        assert_eq!(en.language(), Language::En);
        // Les fragments de statistiques, absents de Data Dragon, suivent aussi.
        assert_eq!(en.catalog().rune_names[&5008], "Adaptive Force");
    }
    assert!(StaticData::cached_in(&file, Language::Fr).is_none());
    let _ = std::fs::remove_file(&file);
}

#[test]
fn the_catalog_says_which_language_its_names_are_in() {
    assert_eq!(StaticData::default().catalog().language, Language::Fr);
}
