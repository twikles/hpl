mod support;

use hpl_lcu::importer::{import_all, import_item_set, import_runes, import_spells, page_title};
use hpl_lcu::{LcuClient, LcuError};
use hpl_shared::{ChampionStats, FlashKey, ImportParts, PartResult, Rated, Role, RunePage, Skill};
use serde_json::{json, Value};
use support::fake_lcu::FakeLcu;

fn rated<T>(value: T) -> Rated<T> {
    Rated {
        value,
        games: 100,
        win_rate: 0.5,
    }
}

fn rune_page() -> RunePage {
    RunePage {
        primary_style_id: 8100,
        sub_style_id: 8200,
        perk_ids: vec![8112, 8126, 8138, 8135, 8226, 8236],
        shard_ids: vec![5008, 5008, 5001],
    }
}

fn stats(spells: [u32; 2]) -> ChampionStats {
    ChampionStats {
        champion_id: 103,
        role: Role::Mid,
        patch: "15.1".into(),
        from_previous_patch: false,
        low_data: false,
        games: 100,
        win_rate: 0.5,
        pick_rate: 0.1,
        ban_rate: 0.1,
        runes: rated(rune_page()),
        spells: rated(spells),
        start_items: rated(vec![1056, 2003, 2003]),
        core_items: rated(vec![6655, 3020, 3089]),
        core_baseline: None,
        core_timings_min: vec![10, 15, 20],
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

fn page(id: u64, name: &str, active: bool) -> Value {
    json!({"id": id, "name": name, "isEditable": true, "isDeletable": true,
           "isActive": active, "current": active, "isValid": true})
}

fn names(fake: &FakeLcu) -> Vec<String> {
    fake.state
        .lock()
        .unwrap()
        .pages
        .iter()
        .map(|p| p["name"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn title_format() {
    assert_eq!(page_title("Ahri", Role::Mid), "HPL · Ahri Mid");
    assert_eq!(page_title("Jinx", Role::Adc), "HPL · Jinx ADC");
    assert_eq!(page_title("", Role::Mid), "HPL · Mid");
}

#[tokio::test]
async fn creates_page_with_exact_payload_and_replaces_old_hpl_page() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().pages =
        vec![page(1, "HPL · Zed Mid", false), page(2, "Ma page", true)];
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    // Our old page is rewritten in place and selected; the user's is untouched.
    assert_eq!(names(&fake), vec!["HPL · Ahri Mid", "Ma page"]);
    let created = fake.state.lock().unwrap().pages[0].clone();
    assert_eq!(created["id"], 1);
    assert_eq!(fake.state.lock().unwrap().current_page_puts, vec![1]);
    assert_eq!(created["name"], "HPL · Ahri Mid");
    assert_eq!(created["primaryStyleId"], 8100);
    assert_eq!(created["subStyleId"], 8200);
    assert_eq!(
        created["selectedPerkIds"],
        json!([8112, 8126, 8138, 8135, 8226, 8236, 5008, 5008, 5001])
    );
    assert_eq!(created["current"], true);
    fake.stop().await;
}

#[tokio::test]
async fn replaces_current_page_when_no_slot_free() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.pages = vec![page(1, "A", false), page(2, "B", true)];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    let st = fake.state.lock().unwrap().clone_pages();
    // A untouched; B overwritten in place (same id, never deleted).
    assert_eq!(st[0], page(1, "A", false));
    assert_eq!(st[1]["id"], 2);
    assert_eq!(st[1]["name"], "HPL · Ahri Mid");
    assert_eq!(st[1]["primaryStyleId"], 8100);
    assert_eq!(st[1]["subStyleId"], 8200);
    assert_eq!(
        st[1]["selectedPerkIds"],
        json!([8112, 8126, 8138, 8135, 8226, 8236, 5008, 5008, 5001])
    );
    assert_eq!(st[1]["current"], true);
    assert_eq!(
        fake.state.lock().unwrap().deleted_page_ids,
        Vec::<u64>::new()
    );
    fake.stop().await;
}

#[tokio::test]
async fn replace_sends_full_page_object_keeping_other_fields() {
    let fake = FakeLcu::start().await;
    let mut original = page(2, "B", true);
    original["isEditable"] = json!(true);
    original["isDeletable"] = json!(true);
    original["order"] = json!(3);
    original["autoModifiedSelections"] = json!([1, 2]);
    original["someUnknownField"] = json!({"x": 1});
    original["current"] = json!(false);
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.pages = vec![page(1, "A", false), original.clone()];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    let bodies = fake.state.lock().unwrap().put_page_bodies.clone();
    assert_eq!(bodies.len(), 1);
    let body = &bodies[0];
    assert_eq!(body["id"], 2);
    assert_eq!(body["isEditable"], true);
    assert_eq!(body["order"], 3);
    assert_eq!(body["autoModifiedSelections"], json!([1, 2]));
    assert_eq!(body["someUnknownField"], json!({"x": 1}));
    assert_eq!(body["name"], "HPL · Ahri Mid");
    assert_eq!(body["primaryStyleId"], 8100);
    assert_eq!(body["subStyleId"], 8200);
    assert_eq!(
        body["selectedPerkIds"],
        json!([8112, 8126, 8138, 8135, 8226, 8236, 5008, 5008, 5001])
    );
    assert_eq!(body["current"], true);
    fake.stop().await;
}

#[tokio::test]
async fn failed_replace_leaves_user_page_untouched() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.fail_put_pages = true;
        st.pages = vec![page(1, "A", false), page(2, "B", true)];
    }
    let lcu = LcuClient::new(&fake.creds);
    let err = import_runes(&lcu, "HPL · Ahri Mid", &rune_page()).await;
    assert!(err.is_err());
    let st = fake.state.lock().unwrap().clone_pages();
    assert_eq!(st, vec![page(1, "A", false), page(2, "B", true)]);
    fake.stop().await;
}

#[tokio::test]
async fn old_hpl_page_is_reused_so_current_page_is_kept() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.lagging_delete = true;
        st.pages = vec![page(1, "HPL · Zed Mid", false), page(2, "B", true)];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["HPL · Ahri Mid", "B"]);
    assert!(fake.state.lock().unwrap().deleted_page_ids.is_empty());
    fake.stop().await;
}

/// A preset page of the client is selected and every slot is taken: our own
/// page is still there to be rewritten.
#[tokio::test]
async fn preset_selected_with_full_slots_rewrites_our_page() {
    let fake = FakeLcu::start().await;
    let preset = json!({"id": 50, "name": "Préréglage", "isEditable": false,
        "isDeletable": false, "isActive": true, "current": true, "isValid": true});
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.lagging_delete = true;
        st.pages = vec![
            preset.clone(),
            page(1, "A", false),
            page(2, "HPL · Zed Mid", false),
        ];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["Préréglage", "A", "HPL · Ahri Mid"]);
    {
        let st = fake.state.lock().unwrap();
        assert!(st.deleted_page_ids.is_empty());
        assert_eq!(st.current_page_puts, vec![2]);
    }
    fake.stop().await;
}

/// The client says a page can be added: a temporary page does not take a
/// slot, so the player's current page is not overwritten.
#[tokio::test]
async fn can_add_custom_page_wins_over_counting_pages() {
    let fake = FakeLcu::start().await;
    let mut temporary = page(7, "Recommandée", false);
    temporary["isTemporary"] = json!(true);
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 3;
        st.can_add_custom_page = Some(true);
        st.pages = vec![page(1, "A", true), temporary];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert!(fake.state.lock().unwrap().put_page_bodies.is_empty());
    assert_eq!(names(&fake), vec!["A", "Recommandée", "HPL · Ahri Mid"]);
    fake.stop().await;
}

#[tokio::test]
async fn temporary_pages_do_not_count_as_taken_slots() {
    let fake = FakeLcu::start().await;
    let mut temporary = page(7, "Recommandée", false);
    temporary["isTemporary"] = json!(true);
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.pages = vec![page(1, "A", true), temporary];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert!(fake.state.lock().unwrap().put_page_bodies.is_empty());
    fake.stop().await;
}

#[tokio::test]
async fn replaces_the_oldest_page_when_a_preset_is_selected_and_slots_are_full() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        let mut preset = page(2, "Preset", true);
        preset["isEditable"] = json!(false);
        let mut recent = page(1, "A", false);
        recent["lastModified"] = json!(200);
        let mut old = page(3, "C", false);
        old["lastModified"] = json!(100);
        st.pages = vec![recent, old, preset];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["A", "HPL · Ahri Mid", "Preset"]);
    assert!(fake.state.lock().unwrap().deleted_page_ids.is_empty());
    fake.stop().await;
}

#[tokio::test]
async fn failed_delete_of_an_extra_hpl_page_does_not_abort_import() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 3;
        st.fail_delete_pages = true;
        st.pages = vec![
            page(1, "HPL · Zed Mid", false),
            page(2, "Ma page", true),
            page(3, "HPL · Lux Mid", false),
        ];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(fake.state.lock().unwrap().deleted_page_ids, vec![3]);
    assert_eq!(
        names(&fake),
        vec!["HPL · Ahri Mid", "Ma page", "HPL · Lux Mid"]
    );
    fake.stop().await;
}

/// Our page cannot be written: the player's pages stay as they are.
#[tokio::test]
async fn failed_write_of_our_page_leaves_user_pages_untouched() {
    let fake = FakeLcu::start().await;
    let before = vec![page(1, "HPL · Zed", false), page(2, "Ma page", true)];
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        st.fail_put_pages = true;
        st.pages = before.clone();
    }
    let lcu = LcuClient::new(&fake.creds);
    assert!(import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .is_err());
    assert_eq!(fake.state.lock().unwrap().clone_pages(), before);
    assert!(fake.state.lock().unwrap().deleted_page_ids.is_empty());
    fake.stop().await;
}

#[tokio::test]
async fn non_deletable_hpl_page_is_not_deleted() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 5;
        let mut p = page(1, "HPL · Locked Mid", false);
        p["isDeletable"] = json!(false);
        st.pages = vec![p];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["HPL · Locked Mid", "HPL · Ahri Mid"]);
    fake.stop().await;
}

#[tokio::test]
async fn flash_goes_on_chosen_key() {
    let fake = FakeLcu::start().await;
    let lcu = LcuClient::new(&fake.creds);
    import_spells(&lcu, [4, 14], FlashKey::F).await.unwrap();
    assert_eq!(
        fake.state.lock().unwrap().my_selection,
        Some(json!({"spell1Id": 14, "spell2Id": 4}))
    );
    import_spells(&lcu, [14, 4], FlashKey::D).await.unwrap();
    assert_eq!(
        fake.state.lock().unwrap().my_selection,
        Some(json!({"spell1Id": 4, "spell2Id": 14}))
    );
    import_spells(&lcu, [11, 6], FlashKey::F).await.unwrap();
    assert_eq!(
        fake.state.lock().unwrap().my_selection,
        Some(json!({"spell1Id": 11, "spell2Id": 6}))
    );
    fake.stop().await;
}

#[tokio::test]
async fn item_set_keeps_user_sets_and_unknown_fields() {
    let fake = FakeLcu::start().await;
    let user = json!({"uid": "u1", "title": "Mon set", "weird": {"x": 1}, "blocks": []});
    fake.state.lock().unwrap().item_sets = json!({
        "accountId": 4242, "timestamp": 77, "extra": [1],
        "itemSets": [user.clone(), {"uid": "old", "title": "HPL · Zed Mid", "blocks": []}]
    });
    let lcu = LcuClient::new(&fake.creds);
    import_item_set(&lcu, "HPL · Ahri Mid", &stats([4, 14]))
        .await
        .unwrap();
    let doc = fake.state.lock().unwrap().item_sets.clone();
    assert_eq!(doc["extra"], json!([1]));
    assert_eq!(doc["timestamp"], 77);
    let sets = doc["itemSets"].as_array().unwrap();
    assert_eq!(sets.len(), 2);
    assert_eq!(sets[0], user);
    let s = &sets[1];
    assert_eq!(s["title"], "HPL · Ahri Mid");
    assert_eq!(s["type"], "custom");
    assert_eq!(s["map"], "any");
    assert_eq!(s["associatedChampions"], json!([103]));
    assert_eq!(s["associatedMaps"], json!([11]));
    assert_eq!(s["startedFrom"], "blank");
    assert!(!s["uid"].as_str().unwrap().is_empty());
    let b = s["blocks"].as_array().unwrap();
    assert_eq!(b[0]["type"], "Départ");
    assert_eq!(
        b[0]["items"],
        json!([{"id": "1056", "count": 1}, {"id": "2003", "count": 2}])
    );
    assert_eq!(b[1]["type"], "Build principal");
    assert_eq!(
        b[1]["items"],
        json!([{"id":"6655","count":1},{"id":"3020","count":1},{"id":"3089","count":1}])
    );
    assert_eq!(b[2]["type"], "Bottes");
    assert_eq!(b[2]["items"], json!([{"id": "3020", "count": 1}]));
    fake.stop().await;
}

#[tokio::test]
async fn item_set_created_when_no_item_sets_array() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().item_sets = json!({"accountId": 4242});
    let lcu = LcuClient::new(&fake.creds);
    let mut st = stats([4, 14]);
    st.boots = None;
    import_item_set(&lcu, "HPL · Ahri Mid", &st).await.unwrap();
    let doc = fake.state.lock().unwrap().item_sets.clone();
    let sets = doc["itemSets"].as_array().unwrap();
    assert_eq!(sets.len(), 1);
    assert_eq!(sets[0]["blocks"].as_array().unwrap().len(), 2);
    fake.stop().await;
}

#[tokio::test]
async fn import_all_parts_are_independent() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().fail_post_pages = true;
    let lcu = LcuClient::new(&fake.creds);
    let r = import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::F, ImportParts::ALL).await;
    assert_eq!(r.runes, PartResult::Error);
    assert_eq!(r.spells, PartResult::Ok);
    assert_eq!(r.items, PartResult::Ok);
    {
        let st = fake.state.lock().unwrap();
        assert!(st.my_selection.is_some());
        assert_eq!(st.item_sets["itemSets"][0]["title"], "HPL · Ahri Mid");
    }
    fake.stop().await;
}

#[tokio::test]
async fn unchecked_items_send_no_item_sets_put() {
    let fake = FakeLcu::start().await;
    let before = fake.state.lock().unwrap().item_sets.clone();
    let lcu = LcuClient::new(&fake.creds);
    let parts = ImportParts {
        items: false,
        ..ImportParts::ALL
    };
    let r = import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::F, parts).await;
    assert_eq!(
        (r.runes, r.spells, r.items),
        (PartResult::Ok, PartResult::Ok, PartResult::Ok)
    );
    {
        let st = fake.state.lock().unwrap();
        assert_eq!(st.item_sets, before, "no PUT on item-sets");
        assert_eq!(st.pages.len(), 1, "runes still imported");
        assert!(st.my_selection.is_some(), "spells still imported");
    }
    fake.stop().await;
}

#[tokio::test]
async fn unchecked_runes_and_spells_touch_nothing_else() {
    let fake = FakeLcu::start().await;
    let lcu = LcuClient::new(&fake.creds);
    let parts = ImportParts {
        runes: false,
        spells: false,
        items: true,
        language: hpl_shared::Language::Fr,
    };
    import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::F, parts).await;
    {
        let st = fake.state.lock().unwrap();
        assert!(st.pages.is_empty() && st.put_page_bodies.is_empty());
        assert!(st.deleted_page_ids.is_empty());
        assert!(st.my_selection.is_none());
        assert_eq!(st.item_sets["itemSets"][0]["title"], "HPL · Ahri Mid");
    }
    fake.stop().await;
}

#[tokio::test]
async fn missing_owned_page_count_errors_without_deleting() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.omit_owned_page_count = true;
        st.pages = vec![page(1, "A", true)];
    }
    let lcu = LcuClient::new(&fake.creds);
    let err = import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Import(_)), "{err:?}");
    assert_eq!(names(&fake), vec!["A"]);
    fake.stop().await;
}

#[tokio::test]
async fn non_deletable_current_page_is_not_replaced() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 1;
        let mut p = page(1, "A", true);
        p["isDeletable"] = json!(false);
        st.pages = vec![p];
    }
    let lcu = LcuClient::new(&fake.creds);
    let err = import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Import(_)), "{err:?}");
    assert_eq!(names(&fake), vec!["A"]);
    fake.stop().await;
}

#[tokio::test]
async fn current_flag_wins_over_is_active() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 2;
        let mut a = page(1, "A", false);
        a["isActive"] = json!(true);
        let mut b = page(2, "B", false);
        b["current"] = json!(true);
        st.pages = vec![a, b];
    }
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["A", "HPL · Ahri Mid"]);
    fake.stop().await;
}

#[tokio::test]
async fn user_page_named_hplfoo_survives() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().pages =
        vec![page(1, "HPLfoo", false), page(2, "HPL · Zed Mid", false)];
    fake.state.lock().unwrap().item_sets = json!({"itemSets": [{"title": "HPLfoo", "blocks": []}]});
    let lcu = LcuClient::new(&fake.creds);
    import_runes(&lcu, "HPL · Ahri Mid", &rune_page())
        .await
        .unwrap();
    import_item_set(&lcu, "HPL · Ahri Mid", &stats([4, 14]))
        .await
        .unwrap();
    assert_eq!(names(&fake), vec!["HPLfoo", "HPL · Ahri Mid"]);
    let doc = fake.state.lock().unwrap().item_sets.clone();
    assert_eq!(doc["itemSets"][0]["title"], "HPLfoo");
    fake.stop().await;
}

#[tokio::test]
async fn empty_blocks_are_skipped() {
    let fake = FakeLcu::start().await;
    let lcu = LcuClient::new(&fake.creds);
    let mut st = stats([4, 14]);
    st.start_items.value.clear();
    st.core_items.value.clear();
    import_item_set(&lcu, "HPL · Ahri Mid", &st).await.unwrap();
    let doc = fake.state.lock().unwrap().item_sets.clone();
    let b = doc["itemSets"][0]["blocks"].as_array().unwrap().clone();
    assert_eq!(b.len(), 1);
    assert_eq!(b[0]["type"], "Bottes");
    fake.stop().await;
}

#[tokio::test]
async fn unexpected_item_sets_payload_is_never_overwritten() {
    for bad in [
        Value::Null,
        json!({"accountId": 1, "itemSets": "oops"}),
        json!([1]),
    ] {
        let fake = FakeLcu::start().await;
        fake.state.lock().unwrap().item_sets = bad.clone();
        let lcu = LcuClient::new(&fake.creds);
        let err = import_item_set(&lcu, "HPL · Ahri Mid", &stats([4, 14]))
            .await
            .unwrap_err();
        assert!(matches!(err, LcuError::Import(_)), "{err:?}");
        // No PUT happened: the stored document is untouched.
        assert_eq!(fake.state.lock().unwrap().item_sets, bad);
        fake.stop().await;
    }
}

#[tokio::test]
async fn a_failed_rune_import_says_why() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.owned_page_count = 1;
        let mut preset = page(1, "Preset", true);
        preset["isDeletable"] = json!(false);
        st.pages = vec![preset];
    }
    let lcu = LcuClient::new(&fake.creds);
    let done = import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::D, ImportParts::ALL).await;
    assert_eq!(done.runes, PartResult::Error);
    assert!(done.runes_error.unwrap().starts_with("aucune place libre"));
    fake.stop().await;
}

#[tokio::test]
async fn failed_spells_and_items_say_why() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.fail_patch_selection = true;
        st.item_sets = json!([]);
    }
    let lcu = LcuClient::new(&fake.creds);
    let done = import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::D, ImportParts::ALL).await;
    assert_eq!(done.runes, PartResult::Ok);
    assert_eq!(done.runes_error, None);
    assert_eq!(
        done.spells_error.as_deref(),
        Some("le client League a refusé les sorts (code 500)")
    );
    assert_eq!(
        done.items_error.as_deref(),
        Some("réponse inattendue du client : rien n'a été écrasé")
    );
    fake.stop().await;
}

#[tokio::test]
async fn english_names_the_item_blocks_and_the_failures_in_english() {
    let fake = FakeLcu::start().await;
    let lcu = LcuClient::new(&fake.creds);
    let parts = ImportParts {
        language: hpl_shared::Language::En,
        ..ImportParts::ALL
    };
    let r = import_all(&lcu, &stats([4, 14]), "Ahri", FlashKey::F, parts).await;
    assert_eq!(r.items, PartResult::Ok);
    let doc = fake.state.lock().unwrap().item_sets.clone();
    let sets = doc["itemSets"].as_array().unwrap();
    let blocks = sets.last().unwrap()["blocks"].as_array().unwrap();
    let names: Vec<_> = blocks.iter().map(|b| b["type"].as_str().unwrap()).collect();
    assert_eq!(names, ["Starting items", "Core build", "Boots"]);
}
