//! Guard against bad query plans: the work SQLite does for each read, counted
//! in virtual machine instructions (no clock), on a base of a known size.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use hpl_shared::{Bracket, Role};

use super::Repo;

const MATCHES: u64 = 3_000;
const DAYS: u64 = 30;
const DAY_MS: u64 = 86_400_000;
const CHAMPIONS: u64 = 20;

/// `MATCHES` games over `DAYS` days and every tier: ten builds (two per role,
/// one winner each) and ten bans apiece.
fn base() -> Repo {
    let repo = Repo::open(":memory:").unwrap();
    repo.lock()
        .execute_batch(&format!(
            "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < {MATCHES} - 1)
             INSERT INTO matches(match_id, patch, game_creation, tier_rank)
             SELECT 'M' || i, '26.10', (i % {DAYS}) * {DAY_MS} + i, i % 10 FROM n;
             WITH RECURSIVE s(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM s WHERE k < 9)
             INSERT INTO builds(match_id, patch, champion_id, role, win, primary_style_id,
               sub_style_id, perk_ids, shard_ids, spells, start_items, core_items,
               core_times_min, skill_path, skill_max_order, tier_rank, queue_id, duration_s,
               kills, deaths, assists, cs, gold, damage, vision_score, damage_taken)
             SELECT match_id, patch, 1 + (CAST(substr(match_id, 2) AS INTEGER) + k) % {CHAMPIONS},
               CASE k % 5 WHEN 0 THEN 'top' WHEN 1 THEN 'jungle' WHEN 2 THEN 'mid'
                 WHEN 3 THEN 'adc' ELSE 'support' END,
               k < 5, 8000, 8100, '[]', '[]', '[4,12]', '[]', '[]', '[]', '[]', '[\"Q\",\"W\",\"E\"]', tier_rank,
               420, 1800, 1, 1, 1, 1, 1, 1, 1, 1
             FROM matches, s;
             INSERT INTO bans(match_id, champion_id) SELECT match_id, champion_id FROM builds;"
        ))
        .unwrap();
    repo
}

/// Instructions run by `read`, to the nearest hundred.
fn work<T>(repo: &Repo, read: impl Fn() -> super::Result<T>) -> u64 {
    let ticks = Arc::new(AtomicU64::new(0));
    let seen = ticks.clone();
    repo.lock().progress_handler(
        100,
        Some(move || {
            seen.fetch_add(100, Ordering::Relaxed);
            false
        }),
    );
    read().unwrap();
    repo.lock().progress_handler(0, None::<fn() -> bool>);
    ticks.load(Ordering::Relaxed)
}

#[test]
fn no_read_costs_more_than_its_data_explains() {
    let r = base();
    // Cached by the server between two new patches.
    r.patches().unwrap();
    let all = Bracket::All;
    let p = "26.10";
    let champ = 3;
    let mid = Role::Mid;
    // Budgets: about three times the work of the good plan on this base. A
    // nested rescan is ten to a hundred times over.
    let cases: Vec<(&str, u64, u64)> = vec![
        ("ban_count", 60_000, work(&r, || r.ban_count(p, champ, all))),
        ("match_count", 30_000, work(&r, || r.match_count(p, all))),
        (
            "builds_for",
            60_000,
            work(&r, || r.builds_for(p, champ, Some(mid), all)),
        ),
        (
            "most_played_role",
            50_000,
            work(&r, || r.most_played_role(p, champ, all)),
        ),
        (
            "role_counts",
            50_000,
            work(&r, || r.role_counts(p, champ, all)),
        ),
        (
            "average_role",
            150_000,
            work(&r, || r.average_role(p, champ, all)),
        ),
        (
            "average_sums",
            40_000,
            work(&r, || r.average_sums(p, champ, mid, all)),
        ),
        (
            "duel_counts",
            300_000,
            work(&r, || r.duel_counts(p, champ, mid, all)),
        ),
        (
            "ally_counts",
            200_000,
            work(&r, || r.ally_counts(p, champ, mid, all)),
        ),
        (
            "duo_counts",
            2_100_000,
            work(&r, || r.duo_counts(p, Role::Adc, Role::Support, all)),
        ),
        (
            "day_counts",
            150_000,
            work(&r, || r.day_counts(champ, mid, all, DAYS as u32)),
        ),
        (
            "patch_figures",
            2_800_000,
            work(&r, || r.patch_figures(p, all, None)),
        ),
        (
            "match_counts_by_tier",
            75_000,
            work(&r, || r.match_counts_by_tier(p)),
        ),
        (
            "matches_stored_since",
            60_000,
            work(&r, || r.matches_stored_since(0)),
        ),
        ("last_match_at", 40_000, work(&r, || r.last_match_at())),
    ];
    let over: Vec<String> = cases
        .iter()
        .filter(|(_, max, got)| got > max)
        .map(|(n, max, got)| format!("{n}: {got} > {max}"))
        .collect();
    assert!(over.is_empty(), "{over:#?}");
}

/// Reading the row behind each index entry costs disk pages that the counter
/// above does not see: the two reads that walk a whole patch must not.
#[test]
fn whole_patch_reads_stay_inside_their_index() {
    let r = Repo::open(":memory:").unwrap();
    let conn = r.lock();
    for (sql, index) in [
        (super::tierlist_rows::PICKS_SQL, "idx_builds_tier"),
        (super::tierlist_rows::BANS_SQL, "idx_bans_match"),
    ] {
        let mut st = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
        let mut rows = st.raw_query();
        let mut plan = String::new();
        while let Some(row) = rows.next().unwrap() {
            plan += &row.get::<_, String>(3).unwrap();
            plan += " | ";
        }
        let wanted = format!("USING COVERING INDEX {index}");
        assert!(plan.contains(&wanted), "{sql}\n{plan}");
    }
}
