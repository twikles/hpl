//! The prepared totals must always say what the games themselves say.

use hpl_shared::{Role, Skill, Tier, TierRange, ROLES};

use super::{migrations, Repo};
use crate::types::{BuildExtra, BuildRow};

fn role_name(r: Role) -> &'static str {
    super::role_str(r)
}

/// A game drawn from `seed`: two players per role, few champions so that
/// totals pile up.
fn game(id: &str, patch: &str, seed: u32) -> (Vec<BuildRow>, Vec<u32>) {
    let builds = (0..10u32)
        .map(|k| BuildRow {
            match_id: id.into(),
            patch: patch.into(),
            champion_id: 1 + (seed * 7 + k) % 13,
            role: ROLES[(k % 5) as usize],
            win: (k < 5) == seed.is_multiple_of(2),
            primary_style_id: 8000,
            sub_style_id: 8100,
            perk_ids: vec![],
            shard_ids: vec![],
            spells: [4, 12],
            start_items: vec![],
            core_items: vec![],
            core_times_min: vec![],
            boots: None,
            skill_path: vec![],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: BuildExtra::default(),
        })
        .collect();
    (builds, (0..5).map(|k| 1 + (seed + k * 3) % 13).collect())
}

fn insert(r: &Repo, id: &str, patch: &str, tier: Tier, seed: u32) {
    let (builds, bans) = game(id, patch, seed);
    r.insert_match(id, patch, tier, 1, &builds, &bans).unwrap();
}

fn rows(r: &Repo, sql: &str) -> Vec<String> {
    let conn = r.lock();
    let mut st = conn.prepare(sql).unwrap();
    let n = st.column_count();
    let out = st
        .query_map([], |row| {
            let cells: rusqlite::Result<Vec<String>> = (0..n)
                .map(|i| {
                    row.get::<_, rusqlite::types::Value>(i)
                        .map(|v| format!("{v:?}"))
                })
                .collect();
            Ok(cells?.join(" "))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    out
}

fn assert_totals_match_the_games(r: &Repo, when: &str) {
    for patch in ["26.9", "26.10"] {
        for (lo, hi) in [(Tier::Iron, None), (Tier::Gold, Some(Tier::Gold))] {
            let range = TierRange {
                min: hpl_shared::Bracket::parse(lo.as_riot()).unwrap_or(hpl_shared::Bracket::All),
                max: hi,
            };
            let (lo, hi) = super::rank_bounds(range);
            let at = format!("patch = '{patch}' AND tier_rank BETWEEN {lo} AND {hi}");
            let got = r.patch_figures(patch, range, None).unwrap();
            if got.matches > 0 {
                let mut picks: Vec<String> = got
                    .picks
                    .iter()
                    .map(|c| {
                        format!(
                            "{} {} {} {}",
                            c.champion_id,
                            role_name(c.role),
                            c.games,
                            c.wins
                        )
                    })
                    .collect();
                picks.sort();
                let mut want: Vec<String> = {
                    let conn = r.lock();
                    let mut st = conn
                        .prepare(&format!(
                            "SELECT champion_id, role, COUNT(*), SUM(win) FROM builds
                             WHERE {at} GROUP BY champion_id, role"
                        ))
                        .unwrap();
                    st.query_map([], |x| {
                        Ok(format!(
                            "{} {} {} {}",
                            x.get::<_, u32>(0)?,
                            x.get::<_, String>(1)?,
                            x.get::<_, u64>(2)?,
                            x.get::<_, u64>(3)?
                        ))
                    })
                    .unwrap()
                    .collect::<rusqlite::Result<_>>()
                    .unwrap()
                };
                want.sort();
                assert_eq!(picks, want, "picks {patch} {lo}-{hi} {when}");
                let mut bans: Vec<(u32, u64)> = got.bans.into_iter().collect();
                bans.sort_unstable();
                let want = rows(
                    r,
                    &format!(
                        "SELECT b.champion_id, COUNT(*) FROM bans b JOIN matches m
                         ON m.match_id = b.match_id WHERE m.patch = '{patch}'
                         AND m.tier_rank BETWEEN {lo} AND {hi} GROUP BY 1 ORDER BY 1"
                    ),
                );
                let bans: Vec<String> = bans
                    .iter()
                    .map(|(c, n)| format!("Integer({c}) Integer({n})"))
                    .collect();
                assert_eq!(bans, want, "bans {patch} {lo}-{hi} {when}");
            }
            for first in ROLES {
                for second in ROLES.into_iter().filter(|s| *s != first) {
                    let mut got: Vec<String> = r
                        .duo_counts(patch, first, second, range)
                        .unwrap()
                        .iter()
                        .map(|p| {
                            assert_eq!(p.second_role, second);
                            format!(
                                "Integer({}) Integer({}) Integer({}) Integer({})",
                                p.first, p.second, p.games, p.wins
                            )
                        })
                        .collect();
                    got.sort();
                    let mut want = rows(
                        r,
                        &format!(
                            "SELECT a.champion_id, b.champion_id, COUNT(*), SUM(a.win)
                             FROM builds a JOIN builds b ON b.match_id = a.match_id
                               AND b.win = a.win AND b.role = '{}'
                             WHERE a.patch = '{patch}' AND a.role = '{}'
                               AND a.tier_rank BETWEEN {lo} AND {hi}
                             GROUP BY 1, 2",
                            role_name(second),
                            role_name(first)
                        ),
                    );
                    want.sort();
                    assert_eq!(
                        got, want,
                        "duo {first:?}/{second:?} {patch} {lo}-{hi} {when}"
                    );
                }
            }
        }
    }
}

fn filled() -> Repo {
    let r = Repo::open(":memory:").unwrap();
    for i in 0..60u32 {
        let patch = if i % 3 == 0 { "26.9" } else { "26.10" };
        let tier = if i % 2 == 0 {
            Tier::Gold
        } else {
            Tier::Diamond
        };
        insert(&r, &format!("M{i}"), patch, tier, i);
    }
    r
}

#[test]
fn totals_follow_every_way_games_change() {
    let r = filled();
    assert_totals_match_the_games(&r, "after inserts");
    // Stored again: same players, then another tier, patch and winners.
    insert(&r, "M1", "26.10", Tier::Diamond, 1);
    assert_totals_match_the_games(&r, "after the same game again");
    insert(&r, "M2", "26.9", Tier::Iron, 3);
    assert_totals_match_the_games(&r, "after a changed game");
    r.mark_match_seen("late").unwrap();
    insert(&r, "late", "26.10", Tier::Gold, 9);
    assert_totals_match_the_games(&r, "after a seen game is filled");
    r.delete_patches_except(&["26.10".into()]).unwrap();
    assert_totals_match_the_games(&r, "after a patch leaves");
    assert_eq!(
        rows(&r, "SELECT COUNT(*) FROM live_duos WHERE patch = '26.9'"),
        ["Integer(0)"]
    );
    r.purge_all().unwrap();
    for table in ["live_picks", "live_bans", "live_duos"] {
        assert_eq!(
            rows(&r, &format!("SELECT COUNT(*) FROM {table}")),
            ["Integer(0)"],
            "{table}"
        );
    }
}

/// The migration counts the games already stored.
#[test]
fn an_existing_base_gets_its_totals() {
    let r = filled();
    {
        let conn = r.lock();
        migrations::drop_totals(&conn);
        conn.execute_batch("PRAGMA user_version = 9;").unwrap();
    }
    let mut conn = r.conn.into_inner().unwrap();
    migrations::run(&mut conn).unwrap();
    let r = Repo::from_connection(conn).unwrap();
    assert_totals_match_the_games(&r, "after the migration");
}
