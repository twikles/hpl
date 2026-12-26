//! `collection_view` against the fake League client: reads only, keeps the last
//! good copy and never shows another account's one.

mod support;

use hpl_lcu::{collection_view, fetch_chroma_skins, CollectionStore, LcuClient};
use hpl_shared::{CollectionIssue, SkinRarity};
use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;
use support::fake_lcu::FakeLcu;

/// Own temporary directory, removed on drop.
struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn store() -> (TempDir, Arc<CollectionStore>) {
    let dir = std::env::temp_dir().join(format!("hpl-collection-{}", uuid::Uuid::new_v4()));
    let store = Arc::new(CollectionStore::new(dir.clone()));
    (TempDir(dir), store)
}

fn fill(fake: &FakeLcu) {
    let mut st = fake.state.lock().unwrap();
    st.champions = Some(json!([
        {"id": 103, "name": "Ahri", "ownership": {"owned": true}},
        {"id": 99, "name": "Lux", "ownership": {"owned": false}}
    ]));
    st.skins = Some(json!([
        {"id": 103001, "championId": 103, "name": "Skin A", "ownership": {"owned": true}},
        {"id": 99007, "championId": 99, "name": "Skin B", "ownership": {"owned": false}}
    ]));
    st.skin_data = Some(
        json!({"99007": {"id": 99007, "rarity": "kUltimate", "isLegacy": true,
        "skinLines": [{"id": 8}]}}),
    );
    st.skin_lines = Some(json!([{"id": 8, "name": "Gardiens"}]));
    st.shop = Some(json!([{"itemId": 103001, "prices": [{"currency": "RP", "cost": 1350}]}]));
}

#[tokio::test]
async fn chromas_lead_to_their_skin() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().skin_data = Some(json!({
        "103004": {"id": 103004, "name": "S", "chromas": [{"id": 103008, "name": "C"}, {"id": 103055}]},
        "103005": {"id": 103005, "chromas": null},
        "103006": {"id": 103006}
    }));
    let got = fetch_chroma_skins(&LcuClient::new(&fake.creds))
        .await
        .unwrap();
    assert_eq!(got, [(103008, 103004), (103055, 103004)].into());
}

#[tokio::test]
async fn open_client_is_read_and_kept() {
    let fake = FakeLcu::start().await;
    fill(&fake);
    let (_tmp, store) = store();

    let view = collection_view(Some(LcuClient::new(&fake.creds)), store.clone(), 77).await;

    assert_eq!(view.issue, None);
    let c = view.collection.unwrap();
    assert_eq!(c.captured_at_ms, 77);
    assert_eq!(c.puuid, "puuid-4242");
    assert_eq!(c.riot_id.unwrap().game_name, "Fake");
    assert_eq!(c.champions.len(), 2);
    assert_eq!(c.skins[0].rarity, None);
    assert_eq!(c.skins[1].rarity, Some(SkinRarity::Ultimate));
    assert_eq!(c.skins[1].legacy, Some(true));
    assert_eq!(c.skins[1].line.as_deref(), Some("Gardiens"));
    assert!(c.skins[1].worlds && !c.skins[0].worlds);
    assert_eq!(c.skins[0].price_rp, Some(1350));
    assert_eq!(c.skins[1].price_rp, None);
    assert_eq!(store.load().unwrap().captured_at_ms, 77);

    // Client closed: the kept copy, dated as when it was read.
    let view = collection_view(None, store, 999).await;
    assert_eq!(view.issue, Some(CollectionIssue::ClientClosed));
    assert_eq!(view.collection.unwrap().captured_at_ms, 77);
    fake.stop().await;
}

#[tokio::test]
async fn closed_client_without_a_copy_gives_nothing() {
    let (_tmp, store) = store();
    let view = collection_view(None, store, 1).await;
    assert_eq!(view.issue, Some(CollectionIssue::ClientClosed));
    assert_eq!(view.collection, None);
}

#[tokio::test]
async fn inventory_not_ready_keeps_the_previous_copy() {
    let fake = FakeLcu::start().await;
    fill(&fake);
    let (_tmp, store) = store();
    let client = LcuClient::new(&fake.creds);
    collection_view(Some(client.clone()), store.clone(), 1).await;

    // 404, then an empty list, then nothing owned: none replaces the copy.
    for champions in [
        None,
        Some(json!([])),
        Some(json!([{"id": 103, "name": "Ahri"}])),
    ] {
        fake.state.lock().unwrap().champions = champions;
        let view = collection_view(Some(client.clone()), store.clone(), 2).await;
        assert_eq!(view.issue, Some(CollectionIssue::ReadFailed));
        assert_eq!(view.collection.unwrap().captured_at_ms, 1);
        assert_eq!(store.load().unwrap().captured_at_ms, 1);
    }

    fill(&fake);
    fake.state.lock().unwrap().skins = None;
    let view = collection_view(Some(client), store, 3).await;
    assert_eq!(view.issue, Some(CollectionIssue::ReadFailed));
    fake.stop().await;
}

#[tokio::test]
async fn another_account_never_sees_the_kept_copy() {
    let fake = FakeLcu::start().await;
    fill(&fake);
    let (_tmp, store) = store();
    let client = LcuClient::new(&fake.creds);
    collection_view(Some(client.clone()), store.clone(), 1).await;

    {
        let mut st = fake.state.lock().unwrap();
        st.summoner_id = 9;
        st.champions = None;
    }
    let view = collection_view(Some(client), store, 2).await;
    assert_eq!(view.issue, Some(CollectionIssue::ReadFailed));
    assert_eq!(view.collection, None);
    fake.stop().await;
}

#[tokio::test]
async fn missing_game_data_and_shop_only_lose_the_extras() {
    let fake = FakeLcu::start().await;
    fill(&fake);
    {
        let mut st = fake.state.lock().unwrap();
        st.skin_data = None;
        st.shop = None;
    }
    let (_tmp, store) = store();
    let view = collection_view(Some(LcuClient::new(&fake.creds)), store, 1).await;
    assert_eq!(view.issue, None);
    assert!(view
        .collection
        .unwrap()
        .skins
        .iter()
        .all(|s| s.rarity.is_none()));
    fake.stop().await;
}

#[tokio::test]
async fn ward_images_come_from_the_client_and_nowhere_else() {
    let fake = FakeLcu::start().await;
    fill(&fake);
    fake.state.lock().unwrap().wards = Some(json!([
        {"id": 1, "name": "Vue", "wardImagePath": "/lol-game-data/assets/wards/ok.png"},
        {"id": 2, "name": "Absente", "wardImagePath": "/lol-game-data/assets/wards/gone.png"},
        {"id": 3, "name": "Pas une image", "wardImagePath": "/lol-game-data/assets/wards/page.png"},
        {"id": 4, "name": "Hors des images", "wardImagePath": "/lol-summoner/v1/current-summoner"},
        {"id": 5, "name": "Remontée", "wardImagePath": "/lol-game-data/assets/../../x"},
        {"id": 6, "name": "Sans chemin"}
    ]));
    let (_tmp, store) = store();
    let view = collection_view(Some(LcuClient::new(&fake.creds)), store, 1).await;
    let images: Vec<_> = view
        .collection
        .unwrap()
        .wards
        .unwrap()
        .into_iter()
        .map(|w| (w.id, w.image))
        .collect();
    assert_eq!(
        images[0],
        (1, Some("data:image/png;base64,iVBORw0KGgp4".into()))
    );
    assert!(
        images[1..].iter().all(|(_, image)| image.is_none()),
        "{images:?}"
    );
    assert_eq!(images.len(), 6);
    fake.stop().await;
}
