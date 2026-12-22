//! Data Dragon kept on disk (wiremock).

use hpl_lcu::static_data::StaticData;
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
