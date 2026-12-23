//! ARAM and Flex aggregates (`mode_matches`, `mode_picks`, `mode_choices`):
//! apart from the solo tables, and without any player identifier.

use hpl_shared::{GameMode, Role};
use rusqlite::{params, params_from_iter};

use super::{role_str, Repo, Result};
use crate::modes::ModeMatch;

/// A champion's games in a queue.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ModePickRow {
    pub champion_id: u32,
    pub games: u64,
    pub wins: u64,
    pub pentas: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModeChoiceRow {
    /// `item`, `keystone` or `spells`.
    pub kind: String,
    pub ids: Vec<u32>,
    pub games: u64,
    pub wins: u64,
}

/// The two spells in one integer column.
const SPELL_BASE: i64 = 100_000;

fn ids_of(kind: &str, choice: i64) -> Vec<u32> {
    let id = |n: i64| u32::try_from(n).unwrap_or(0);
    if kind == "spells" {
        vec![id(choice / SPELL_BASE), id(choice % SPELL_BASE)]
    } else {
        vec![id(choice)]
    }
}

impl Repo {
    pub fn has_mode_match(&self, id: &str) -> Result<bool> {
        let n: bool = self.read().query_row(
            "SELECT EXISTS(SELECT 1 FROM mode_matches WHERE match_id = ?1)",
            [id],
            |r| r.get(0),
        )?;
        Ok(n)
    }

    /// Stores one game, left out or not, in one transaction; a game already
    /// stored changes nothing.
    pub fn record_mode_match(&self, id: &str, mode: GameMode, game: &ModeMatch) -> Result<()> {
        let queue = mode.queue_id();
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let new = tx.execute(
            "INSERT OR IGNORE INTO mode_matches VALUES(?1, ?2, ?3, ?4, ?5)",
            params![id, queue, game.patch, game.created, game.players.is_some()],
        )?;
        if new == 0 {
            return Ok(());
        }
        {
            let mut pick = tx.prepare_cached(
                "INSERT INTO mode_picks VALUES(?1, ?2, ?3, ?4, 1, ?5, ?6)
                 ON CONFLICT(queue_id, patch, champion_id, role) DO UPDATE SET
                   games = games + 1, wins = wins + excluded.wins,
                   pentas = pentas + excluded.pentas",
            )?;
            let mut choice = tx.prepare_cached(
                "INSERT INTO mode_choices VALUES(?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)
                 ON CONFLICT(queue_id, patch, champion_id, role, kind, choice) DO UPDATE SET
                   games = games + 1, wins = wins + excluded.wins",
            )?;
            for p in game.players.iter().flatten() {
                let role = p.role.map_or("", role_str);
                pick.execute(params![
                    queue,
                    game.patch,
                    role,
                    p.champion_id,
                    p.win,
                    p.pentas
                ])?;
                let items = p.items.iter().map(|i| ("item", i64::from(*i)));
                let keystone = p.keystone.map(|k| ("keystone", i64::from(k)));
                let spells = p
                    .spells
                    .map(|(a, b)| ("spells", i64::from(a) * SPELL_BASE + i64::from(b)));
                for (kind, value) in items.chain(keystone).chain(spells) {
                    choice.execute(params![
                        queue,
                        game.patch,
                        role,
                        p.champion_id,
                        kind,
                        value,
                        p.win
                    ])?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Games counted and the start of the oldest (epoch ms).
    pub fn mode_totals(&self, mode: GameMode, patch: &str) -> Result<(u64, Option<i64>)> {
        let totals = self.read().query_row(
            "SELECT COUNT(*), MIN(created) FROM mode_matches
             WHERE queue_id = ?1 AND patch = ?2 AND state = 1",
            params![mode.queue_id(), patch],
            |r| Ok((r.get::<_, i64>(0)?, r.get(1)?)),
        )?;
        Ok((u64::try_from(totals.0).unwrap_or(0), totals.1))
    }

    /// Every champion, or one; all roles together unless `role` is given.
    pub fn mode_picks(
        &self,
        mode: GameMode,
        patch: &str,
        role: Option<Role>,
        champion_id: Option<u32>,
    ) -> Result<Vec<ModePickRow>> {
        let conn = self.read();
        let mut st = conn.prepare_cached(
            "SELECT champion_id, SUM(games), SUM(wins), SUM(pentas) FROM mode_picks
             WHERE queue_id = ?1 AND patch = ?2 AND (?3 IS NULL OR role = ?3)
               AND (?4 IS NULL OR champion_id = ?4)
             GROUP BY champion_id ORDER BY SUM(games) DESC, champion_id",
        )?;
        let rows = st
            .query_map(
                params![mode.queue_id(), patch, role.map(role_str), champion_id],
                |r| {
                    let n = |i| r.get::<_, i64>(i).map(|v| u64::try_from(v).unwrap_or(0));
                    Ok(ModePickRow {
                        champion_id: r.get(0)?,
                        games: n(1)?,
                        wins: n(2)?,
                        pentas: n(3)?,
                    })
                },
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// A champion's choices with at least `min_games`, most played first.
    pub fn mode_choices(
        &self,
        mode: GameMode,
        patch: &str,
        role: Option<Role>,
        champion_id: u32,
        min_games: u32,
    ) -> Result<Vec<ModeChoiceRow>> {
        let conn = self.read();
        let mut st = conn.prepare_cached(
            "SELECT kind, choice, SUM(games), SUM(wins) FROM mode_choices
             WHERE queue_id = ?1 AND patch = ?2 AND champion_id = ?4
               AND (?3 IS NULL OR role = ?3)
             GROUP BY kind, choice HAVING SUM(games) >= ?5
             ORDER BY kind, SUM(games) DESC, choice",
        )?;
        let rows = st
            .query_map(
                params![
                    mode.queue_id(),
                    patch,
                    role.map(role_str),
                    champion_id,
                    min_games
                ],
                |r| {
                    let kind: String = r.get(0)?;
                    let n = |i| r.get::<_, i64>(i).map(|v| u64::try_from(v).unwrap_or(0));
                    Ok(ModeChoiceRow {
                        ids: ids_of(&kind, r.get(1)?),
                        games: n(2)?,
                        wins: n(3)?,
                        kind,
                    })
                },
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Drops the figures of the patches not in `allowed`, and the ids of their
    /// games once older than the crawl looks back.
    pub fn purge_modes(&self, allowed: &[String], before_ms: i64) -> Result<()> {
        // No patch known: nothing to compare with, keep everything.
        if allowed.is_empty() {
            return Ok(());
        }
        let marks = vec!["?"; allowed.len()].join(",");
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for table in ["mode_picks", "mode_choices"] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE patch NOT IN ({marks})"),
                params_from_iter(allowed),
            )?;
        }
        tx.execute(
            &format!(
                "DELETE FROM mode_matches WHERE patch NOT IN ({marks}) AND created < {before_ms}"
            ),
            params_from_iter(allowed),
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modes::ModePlayer;

    fn player(champion_id: u32, role: Option<Role>, win: bool) -> ModePlayer {
        ModePlayer {
            champion_id,
            role,
            win,
            pentas: 1,
            items: vec![6655, 3020],
            keystone: Some(8112),
            spells: Some((4, 32)),
        }
    }

    fn game(patch: &str, created: i64, players: Vec<ModePlayer>) -> ModeMatch {
        ModeMatch {
            patch: patch.into(),
            created,
            players: Some(players),
        }
    }

    #[test]
    fn games_add_up_once_and_left_out_games_count_for_nothing() {
        let repo = Repo::open(":memory:").unwrap();
        let m = GameMode::Aram;
        repo.record_mode_match("a", m, &game("26.10", 2000, vec![player(1, None, true)]))
            .unwrap();
        // The same game again: nothing changes.
        repo.record_mode_match("a", m, &game("26.10", 2000, vec![player(1, None, true)]))
            .unwrap();
        repo.record_mode_match("b", m, &game("26.10", 1000, vec![player(1, None, false)]))
            .unwrap();
        let mut out = game("26.10", 5, Vec::new());
        out.players = None;
        repo.record_mode_match("c", m, &out).unwrap();
        assert!(repo.has_mode_match("c").unwrap());
        // Nothing reaches the solo tables.
        let solo: i64 = repo
            .lock()
            .query_row(
                "SELECT (SELECT COUNT(*) FROM matches) + (SELECT COUNT(*) FROM builds)
                      + (SELECT COUNT(*) FROM live_picks)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(solo, 0);
        assert!(!repo.has_mode_match("d").unwrap());
        assert_eq!(repo.mode_totals(m, "26.10").unwrap(), (2, Some(1000)));
        assert_eq!(
            repo.mode_totals(GameMode::Flex, "26.10").unwrap(),
            (0, None)
        );
        assert_eq!(
            repo.mode_picks(m, "26.10", None, None).unwrap(),
            [ModePickRow {
                champion_id: 1,
                games: 2,
                wins: 1,
                pentas: 2
            }]
        );
        let choices = repo.mode_choices(m, "26.10", None, 1, 2).unwrap();
        let got: Vec<_> = choices
            .iter()
            .map(|c| (c.kind.as_str(), c.ids.clone(), c.games, c.wins))
            .collect();
        assert_eq!(
            got,
            [
                ("item", vec![3020], 2, 1),
                ("item", vec![6655], 2, 1),
                ("keystone", vec![8112], 2, 1),
                ("spells", vec![4, 32], 2, 1),
            ]
        );
        assert!(repo
            .mode_choices(m, "26.10", None, 1, 3)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn roles_can_be_read_alone_or_together() {
        let repo = Repo::open(":memory:").unwrap();
        let m = GameMode::Flex;
        for (id, role) in [("a", Role::Mid), ("b", Role::Top)] {
            repo.record_mode_match(id, m, &game("26.10", 1, vec![player(1, Some(role), true)]))
                .unwrap();
        }
        let games = |role| repo.mode_picks(m, "26.10", role, Some(1)).unwrap()[0].games;
        assert_eq!((games(None), games(Some(Role::Mid))), (2, 1));
        assert!(repo
            .mode_picks(m, "26.10", Some(Role::Adc), None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn purge_keeps_the_kept_patches_and_purge_all_empties_the_tables() {
        let repo = Repo::open(":memory:").unwrap();
        let m = GameMode::Aram;
        let one = |patch: &str, created| game(patch, created, vec![player(1, None, true)]);
        repo.record_mode_match("old", m, &one("26.8", 10)).unwrap();
        repo.record_mode_match("late", m, &one("26.8", 900))
            .unwrap();
        repo.record_mode_match("new", m, &one("26.10", 10)).unwrap();
        repo.purge_modes(&["26.10".into()], 500).unwrap();
        assert_eq!(repo.mode_totals(m, "26.8").unwrap().0, 1);
        assert!(repo.mode_picks(m, "26.8", None, None).unwrap().is_empty());
        assert!(!repo.has_mode_match("old").unwrap());
        // Still in the crawl's window: not read from Riot a second time.
        assert!(repo.has_mode_match("late").unwrap());
        assert_eq!(repo.mode_picks(m, "26.10", None, None).unwrap().len(), 1);
        repo.purge_all().unwrap();
        for id in ["late", "new"] {
            assert!(!repo.has_mode_match(id).unwrap(), "{id}");
        }
        assert!(repo.mode_picks(m, "26.10", None, None).unwrap().is_empty());
        assert!(repo
            .mode_choices(m, "26.10", None, 1, 1)
            .unwrap()
            .is_empty());
    }
}
