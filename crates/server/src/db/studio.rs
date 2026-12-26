//! Sommes du Data Studio (`studio_sums`) : une ligne par mesure, patch, voie,
//! rang et champion, et la date de la plus ancienne partie comptée. Aucun
//! joueur, aucune ligne par partie.

use hpl_shared::{Role, StudioBy, StudioMetric};
use rusqlite::{params, Connection, OptionalExtension};

use super::{role_str, Repo, Result};
use crate::studio::GameFigures;

/// Une ligne demandée : `key` est le champion ou le `tier_rank`.
#[derive(Debug, PartialEq, Eq)]
pub struct StudioSum {
    pub key: u32,
    pub games: u64,
    pub total: u64,
    pub seconds: u64,
    /// Games whose side is kept, and among them those of the blue side.
    pub sided_games: u64,
    pub sided_total: u64,
    pub blue_games: u64,
    pub blue_total: u64,
}

/// Ajoute une partie, dans la transaction qui l'enregistre.
pub(super) fn add_figures(
    conn: &Connection,
    patch: &str,
    tier_rank: u8,
    created: i64,
    game: &GameFigures,
) -> Result<()> {
    let mut sum = conn.prepare_cached(
        "INSERT INTO studio_sums(metric, patch, role, tier_rank, champion_id, games, total, seconds,
           sided_games, sided_total, blue_games, blue_total)
         VALUES(?1, ?2, ?3, ?4, ?5, 1, ?6, ?7,
           ?8 IS NOT NULL, iif(?8 IS NULL, 0, ?6), ifnull(?8, 0), iif(?8, ?6, 0))
         ON CONFLICT(metric, patch, role, tier_rank, champion_id) DO UPDATE SET
           games = games + 1, total = total + excluded.total,
           seconds = seconds + excluded.seconds,
           sided_games = sided_games + excluded.sided_games,
           sided_total = sided_total + excluded.sided_total,
           blue_games = blue_games + excluded.blue_games,
           blue_total = blue_total + excluded.blue_total",
    )?;
    let mut since = conn.prepare_cached(
        "INSERT INTO studio_since(patch, metric, first_ms) VALUES(?1, ?2, ?3)
         ON CONFLICT(patch, metric) DO UPDATE SET first_ms = min(first_ms, excluded.first_ms)",
    )?;
    let mut seen = Vec::new();
    for player in &game.players {
        for &(metric, value) in &player.values {
            sum.execute(params![
                metric.as_str(),
                patch,
                role_str(player.role),
                tier_rank,
                player.champion_id,
                i64::try_from(value).unwrap_or(i64::MAX),
                game.duration_s,
                player.blue,
            ])?;
            // A game without its date does not move the start date.
            if created > 0 && !seen.contains(&metric) {
                seen.push(metric);
                since.execute(params![patch, metric.as_str(), created])?;
            }
        }
    }
    Ok(())
}

/// Reprise des parties déjà stockées, pour les mesures que `builds` porte : un
/// seul parcours de `builds`, puis les sommes par mesure depuis une table
/// temporaire. Les lignes d'avant les chiffres (`platform` nul) et les remakes
/// sont laissés.
pub(super) fn backfill(conn: &Connection) -> Result<()> {
    use StudioMetric::*;
    // Mesure, valeur, parties retenues.
    const FROM_BUILDS: [(StudioMetric, &str, &str); 13] = [
        (Kills, "b.kills", "b.kills IS NOT NULL"),
        (Deaths, "b.deaths", "b.deaths IS NOT NULL"),
        (Assists, "b.assists", "b.assists IS NOT NULL"),
        (Cs, "b.cs", "b.cs IS NOT NULL"),
        (Gold, "b.gold", "b.gold IS NOT NULL"),
        (Damage, "b.damage", "b.damage IS NOT NULL"),
        (DamageTaken, "b.damage_taken", "b.damage_taken IS NOT NULL"),
        (Vision, "b.vision_score", "b.vision_score IS NOT NULL"),
        (Duration, "b.duration_s", "1"),
        (WinBlue, "b.win", "b.team_id = 100"),
        (WinRed, "b.win", "b.team_id = 200"),
        (WinEarly, "b.win", "b.duration_s < 1320"),
        (WinLate, "b.win", "b.duration_s > 2100"),
    ];
    let columns: Vec<String> = FROM_BUILDS
        .iter()
        .enumerate()
        .map(|(i, (_, value, kept))| {
            format!(
                "COUNT(*) FILTER (WHERE {kept}) AS g{i},
                 SUM({value}) FILTER (WHERE {kept}) AS t{i},
                 SUM(b.duration_s) FILTER (WHERE {kept}) AS s{i},
                 MIN(m.game_creation) FILTER (WHERE {kept} AND m.game_creation > 0) AS f{i}"
            )
        })
        .collect();
    conn.execute_batch(&format!(
        "CREATE TEMP TABLE studio_fill AS
         SELECT b.patch AS patch, b.role AS role, b.tier_rank AS tier_rank,
                b.champion_id AS champion_id, {}
         FROM builds b LEFT JOIN matches m ON m.match_id = b.match_id
         WHERE b.platform IS NOT NULL AND b.duration_s >= 300 AND b.tier_rank IS NOT NULL
         GROUP BY 1, 2, 3, 4",
        columns.join(",")
    ))?;
    for (i, (metric, _, _)) in FROM_BUILDS.iter().enumerate() {
        let name = metric.as_str();
        conn.execute_batch(&format!(
            "INSERT INTO studio_sums(metric, patch, role, tier_rank, champion_id, games, total, seconds)
             SELECT '{name}', patch, role, tier_rank, champion_id, g{i}, t{i}, s{i}
             FROM studio_fill WHERE g{i} > 0;
             INSERT INTO studio_since(patch, metric, first_ms)
             SELECT patch, '{name}', MIN(f{i}) FROM studio_fill
             WHERE f{i} IS NOT NULL GROUP BY patch;"
        ))?;
    }
    conn.execute_batch("DROP TABLE studio_fill")?;
    Ok(())
}

impl Repo {
    /// Les sommes d'une mesure sur `patch`, par champion ou par rang, pour les
    /// rangs `ranks` (bornes comprises) et la voie `role` (toutes sinon).
    pub fn studio_sums(
        &self,
        patch: &str,
        metric: StudioMetric,
        by: StudioBy,
        role: Option<Role>,
        ranks: (u8, u8),
    ) -> Result<Vec<StudioSum>> {
        let key = match by {
            StudioBy::Champion => "champion_id",
            StudioBy::Tier => "tier_rank",
        };
        let conn = self.read();
        let mut st = conn.prepare_cached(&format!(
            "SELECT {key}, SUM(games), SUM(total), SUM(seconds), SUM(sided_games),
                    SUM(sided_total), SUM(blue_games), SUM(blue_total) FROM studio_sums
             WHERE metric = ?1 AND patch = ?2 AND tier_rank BETWEEN ?3 AND ?4
               AND (?5 IS NULL OR role = ?5)
             GROUP BY 1 ORDER BY 1"
        ))?;
        let rows = st
            .query_map(
                params![metric.as_str(), patch, ranks.0, ranks.1, role.map(role_str)],
                |r| {
                    Ok(StudioSum {
                        key: r.get(0)?,
                        games: r.get::<_, i64>(1)?.max(0) as u64,
                        total: r.get::<_, i64>(2)?.max(0) as u64,
                        seconds: r.get::<_, i64>(3)?.max(0) as u64,
                        sided_games: r.get::<_, i64>(4)?.max(0) as u64,
                        sided_total: r.get::<_, i64>(5)?.max(0) as u64,
                        blue_games: r.get::<_, i64>(6)?.max(0) as u64,
                        blue_total: r.get::<_, i64>(7)?.max(0) as u64,
                    })
                },
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Début de la plus ancienne partie comptée pour cette mesure.
    pub fn studio_since(&self, patch: &str, metric: StudioMetric) -> Result<Option<i64>> {
        Ok(self
            .read()
            .query_row(
                "SELECT first_ms FROM studio_since WHERE patch = ?1 AND metric = ?2",
                params![patch, metric.as_str()],
                |r| r.get(0),
            )
            .optional()?)
    }
}

/// Rows of `(key, count)`.
fn counts(conn: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<Vec<(i64, u64)>> {
    let mut st = conn.prepare_cached(sql)?;
    let rows = st
        .query_map(p, |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

/// The overview pages' counts. Measured read-only on production (72 800 games
/// of one patch): 4 ms by rank, 30 ms by hour, 1 ms for the icons.
impl Repo {
    /// Games of `patch` by `tier_rank`, from the archive once purged.
    pub fn studio_rank_games(&self, patch: &str) -> Result<Vec<(i64, u64)>> {
        let conn = self.read();
        let live = counts(
            &conn,
            "SELECT tier_rank, COUNT(*) FROM matches WHERE patch = ?1 GROUP BY 1 ORDER BY 1",
            [patch],
        )?;
        if !live.is_empty() {
            return Ok(live);
        }
        counts(
            &conn,
            "SELECT tier_rank, SUM(matches) FROM patch_totals WHERE patch = ?1 GROUP BY 1 ORDER BY 1",
            [patch],
        )
    }

    /// Games of `patch` by UTC hour of their start.
    pub fn studio_hours(&self, patch: &str) -> Result<Vec<(i64, u64)>> {
        counts(
            &self.read(),
            "SELECT (game_creation / 3600000) % 24, COUNT(*) FROM matches
             WHERE patch = ?1 AND game_creation > 0 GROUP BY 1",
            [patch],
        )
    }

    /// Profile icons of the listed players, those held by `min` players at
    /// least, and how many players have a known icon.
    pub fn studio_icons(&self, min: u32, top: u32) -> Result<(Vec<(i64, u64)>, u64)> {
        let conn = self.read();
        let icons = counts(
            &conn,
            "SELECT profile_icon_id, COUNT(*) FROM ladder_names
             WHERE profile_icon_id IS NOT NULL GROUP BY 1 HAVING COUNT(*) >= ?1
             ORDER BY 2 DESC, 1 LIMIT ?2",
            [min, top],
        )?;
        let known = conn.query_row("SELECT COUNT(profile_icon_id) FROM ladder_names", [], |r| {
            r.get(0)
        })?;
        Ok((icons, known))
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{Skill, StudioMetric::*, Tier};

    use super::*;
    use crate::studio::PlayerFigures;
    use crate::types::{BuildExtra, BuildRow};

    fn game(champion_id: u32, values: &[(StudioMetric, u64)]) -> GameFigures {
        GameFigures {
            duration_s: 1800,
            players: vec![PlayerFigures {
                champion_id,
                role: Role::Mid,
                blue: None,
                values: values.to_vec(),
                damage: None,
            }],
        }
    }

    fn sum(key: u32, games: u64, total: u64, seconds: u64) -> StudioSum {
        StudioSum {
            key,
            games,
            total,
            seconds,
            sided_games: 0,
            sided_total: 0,
            blue_games: 0,
            blue_total: 0,
        }
    }

    fn store(r: &Repo, id: &str, patch: &str, tier: Tier, at: i64, g: &GameFigures) {
        r.insert_match_with_studio(id, patch, tier, at, &[], &[], g)
            .unwrap();
    }

    fn by_champion(r: &Repo, patch: &str, metric: StudioMetric) -> Vec<StudioSum> {
        r.studio_sums(patch, metric, StudioBy::Champion, None, (0, 9))
            .unwrap()
    }

    #[test]
    fn a_match_stored_twice_is_counted_once_even_after_being_seen() {
        let r = Repo::open(":memory:").unwrap();
        r.mark_match_seen("A").unwrap();
        let g = game(1, &[(Kills, 4)]);
        store(&r, "A", "26.9", Tier::Gold, 50, &g);
        store(&r, "A", "26.9", Tier::Gold, 50, &g);
        assert_eq!(by_champion(&r, "26.9", Kills), [sum(1, 1, 4, 1800)]);
    }

    #[test]
    fn games_and_start_date_belong_to_each_metric() {
        let r = Repo::open(":memory:").unwrap();
        store(&r, "A", "26.9", Tier::Gold, 100, &game(1, &[(Kills, 4)]));
        store(
            &r,
            "B",
            "26.9",
            Tier::Diamond,
            200,
            &game(1, &[(Kills, 6), (Pings, 9)]),
        );
        store(&r, "C", "26.9", Tier::Diamond, 300, &game(2, &[(Kills, 1)]));
        assert_eq!(
            by_champion(&r, "26.9", Kills),
            [sum(1, 2, 10, 3600), sum(2, 1, 1, 1800)]
        );
        assert_eq!(by_champion(&r, "26.9", Pings), [sum(1, 1, 9, 1800)]);
        assert_eq!(r.studio_since("26.9", Kills).unwrap(), Some(100));
        assert_eq!(r.studio_since("26.9", Pings).unwrap(), Some(200));
        assert_eq!(r.studio_since("26.9", Deaths).unwrap(), None);
        let diamond = Tier::Diamond.rank();
        let by_tier = r
            .studio_sums("26.9", Kills, StudioBy::Tier, Some(Role::Mid), (0, 9))
            .unwrap();
        assert_eq!(
            by_tier,
            [
                sum(u32::from(Tier::Gold.rank()), 1, 4, 1800),
                sum(u32::from(diamond), 2, 7, 3600)
            ]
        );
        assert_eq!(
            r.studio_sums("26.9", Kills, StudioBy::Champion, None, (diamond, 9))
                .unwrap(),
            [sum(1, 1, 6, 1800), sum(2, 1, 1, 1800)]
        );
        assert!(r
            .studio_sums("26.9", Kills, StudioBy::Champion, Some(Role::Top), (0, 9))
            .unwrap()
            .is_empty());
    }

    fn rows_left(r: &Repo, patch: &str) -> i64 {
        r.lock()
            .query_row(
                "SELECT (SELECT COUNT(*) FROM studio_sums WHERE patch = ?1)
                      + (SELECT COUNT(*) FROM studio_since WHERE patch = ?1)",
                [patch],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn purges_empty_the_studio_tables() {
        let r = Repo::open(":memory:").unwrap();
        store(&r, "A", "26.9", Tier::Gold, 1, &game(1, &[(Kills, 1)]));
        store(&r, "B", "26.10", Tier::Gold, 2, &game(1, &[(Kills, 2)]));
        r.delete_patches_except(&["26.10".to_string()]).unwrap();
        assert_eq!(rows_left(&r, "26.9"), 0);
        assert_eq!(rows_left(&r, "26.10"), 2);
        r.purge_all().unwrap();
        assert_eq!(rows_left(&r, "26.10"), 0);
    }

    fn build(id: &str, team: u32, win: bool, duration: u32, kills: Option<u32>) -> BuildRow {
        BuildRow {
            match_id: id.into(),
            patch: "26.9".into(),
            champion_id: 1,
            role: Role::Mid,
            win,
            primary_style_id: 8100,
            sub_style_id: 8300,
            perk_ids: vec![],
            shard_ids: vec![],
            spells: [4, 14],
            start_items: vec![],
            core_items: vec![],
            core_times_min: vec![],
            boots: None,
            skill_path: vec![],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: BuildExtra {
                team_id: Some(team),
                duration_s: Some(duration),
                platform: Some("euw1".into()),
                kills,
                gold: Some(1000),
                ..Default::default()
            },
        }
    }

    #[test]
    fn the_backfill_equals_the_sums_of_the_stored_builds() {
        let r = Repo::open(":memory:").unwrap();
        for (id, at, b) in [
            ("A", 100, build("A", 100, true, 1200, Some(3))),
            ("B", 200, build("B", 200, false, 2400, Some(5))),
            ("C", 300, build("C", 100, true, 1800, None)),
            ("R", 400, build("R", 100, true, 200, Some(9))),
        ] {
            r.insert_match(id, "26.9", Tier::Gold, at, &[b], &[])
                .unwrap();
        }
        let mut old = build("O", 100, true, 1800, Some(7));
        old.extra.platform = None;
        r.insert_match("O", "26.9", Tier::Gold, 1, &[old], &[])
            .unwrap();
        backfill(&r.lock()).unwrap();
        // The remake and the row from before the figures are left out.
        assert_eq!(by_champion(&r, "26.9", Kills), [sum(1, 2, 8, 3600)]);
        assert_eq!(by_champion(&r, "26.9", Gold), [sum(1, 3, 3000, 5400)]);
        assert_eq!(by_champion(&r, "26.9", Duration), [sum(1, 3, 5400, 5400)]);
        assert_eq!(by_champion(&r, "26.9", WinBlue), [sum(1, 2, 2, 3000)]);
        assert_eq!(by_champion(&r, "26.9", WinRed), [sum(1, 1, 0, 2400)]);
        assert_eq!(by_champion(&r, "26.9", WinEarly), [sum(1, 1, 1, 1200)]);
        assert_eq!(by_champion(&r, "26.9", WinLate), [sum(1, 1, 0, 2400)]);
        assert_eq!(r.studio_since("26.9", Kills).unwrap(), Some(100));
        assert!(by_champion(&r, "26.9", SoloKills).is_empty());
    }
}
