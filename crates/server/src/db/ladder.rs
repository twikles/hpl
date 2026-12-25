//! Ladder cache: apex league lists, resolved names and podium icons.

use std::collections::{HashMap, HashSet};

use hpl_shared::{LadderQueue, Tier};
use rusqlite::params;

use super::{Repo, Result};

/// One player of a league-v4 apex list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LadderRow {
    pub puuid: String,
    pub tier: Tier,
    pub lp: u32,
    pub wins: u32,
    pub losses: u32,
}

/// A resolved Riot ID, with the profile icon once known (podium only).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LadderName {
    pub game_name: String,
    pub tag_line: String,
    pub resolved_at: i64,
    pub profile_icon_id: Option<u32>,
    pub icon_at: Option<i64>,
}

fn q(queue: LadderQueue) -> &'static str {
    queue.riot_name()
}

impl Repo {
    /// Replaces the stored list of (`queue`, `tier`) by `rows`, atomically,
    /// and stamps it fetched at `now`. Names of players who left every list
    /// and were resolved before `names_before` are dropped.
    pub fn replace_ladder_tier(
        &self,
        queue: LadderQueue,
        tier: Tier,
        rows: &[LadderRow],
        now: i64,
        names_before: i64,
    ) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM ladder_entries WHERE queue = ?1 AND tier = ?2",
            params![q(queue), tier.as_riot()],
        )?;
        {
            // A player moving between lists (Master -> Grandmaster) is replaced.
            let mut st = tx.prepare(
                "INSERT OR REPLACE INTO ladder_entries(queue, puuid, tier, lp, wins, losses)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            for r in rows {
                st.execute(params![
                    q(queue),
                    r.puuid,
                    r.tier.as_riot(),
                    r.lp,
                    r.wins,
                    r.losses
                ])?;
            }
        }
        // Erased players never come back through the public lists.
        tx.execute(
            "DELETE FROM ladder_entries WHERE puuid IN (SELECT puuid FROM forgotten_puuids)",
            [],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO ladder_fetched(queue, tier, fetched_at) VALUES(?1, ?2, ?3)",
            params![q(queue), tier.as_riot(), now],
        )?;
        tx.execute(
            "DELETE FROM ladder_names WHERE resolved_at < ?1
               AND puuid NOT IN (SELECT puuid FROM ladder_entries)",
            [names_before],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// When (`queue`, `tier`) was last fetched.
    pub fn ladder_fetched_at(&self, queue: LadderQueue, tier: Tier) -> Result<Option<i64>> {
        use rusqlite::OptionalExtension;
        Ok(self
            .read()
            .query_row(
                "SELECT fetched_at FROM ladder_fetched WHERE queue = ?1 AND tier = ?2",
                params![q(queue), tier.as_riot()],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Oldest fetch time over the lists of `queue` (`None` while one is missing).
    pub fn ladder_updated_at(&self, queue: LadderQueue) -> Result<Option<i64>> {
        let (n, min): (i64, Option<i64>) = self.read().query_row(
            "SELECT COUNT(*), MIN(fetched_at) FROM ladder_fetched WHERE queue = ?1",
            [q(queue)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(if n == 0 { None } else { min })
    }

    /// Every stored row of `queue`, in no particular order.
    pub fn ladder_rows(&self, queue: LadderQueue) -> Result<Vec<LadderRow>> {
        let conn = self.read();
        let mut st = conn
            .prepare("SELECT puuid, tier, lp, wins, losses FROM ladder_entries WHERE queue = ?1")?;
        let raw = st
            .query_map([q(queue)], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, u32>(2)?,
                    r.get::<_, u32>(3)?,
                    r.get::<_, u32>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(raw
            .into_iter()
            .filter_map(|(puuid, tier, lp, wins, losses)| {
                Some(LadderRow {
                    puuid,
                    tier: Tier::from_riot(&tier)?,
                    lp,
                    wins,
                    losses,
                })
            })
            .collect())
    }

    /// Names (and icons) known for the players of `queue`.
    pub fn ladder_names(&self, queue: LadderQueue) -> Result<HashMap<String, LadderName>> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT n.puuid, n.game_name, n.tag_line, n.resolved_at, n.profile_icon_id, n.icon_at
             FROM ladder_names n JOIN ladder_entries e ON e.puuid = n.puuid WHERE e.queue = ?1",
        )?;
        let rows = st
            .query_map([q(queue)], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    LadderName {
                        game_name: r.get(1)?,
                        tag_line: r.get(2)?,
                        resolved_at: r.get(3)?,
                        profile_icon_id: r.get(4)?,
                        icon_at: r.get(5)?,
                    },
                ))
            })?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        Ok(rows)
    }

    /// Stores a resolved Riot ID (keeps a known icon).
    pub fn save_ladder_name(
        &self,
        puuid: &str,
        game_name: &str,
        tag_line: &str,
        now: i64,
    ) -> Result<()> {
        self.lock().execute(
            "INSERT INTO ladder_names(puuid, game_name, tag_line, resolved_at)
             SELECT ?1, ?2, ?3, ?4
             WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?1)
             ON CONFLICT(puuid) DO UPDATE SET
               game_name = excluded.game_name, tag_line = excluded.tag_line,
               resolved_at = excluded.resolved_at",
            params![puuid, game_name, tag_line, now],
        )?;
        Ok(())
    }

    /// Remembers that the icon was asked for, keeping the known one.
    pub fn mark_ladder_icon_tried(&self, puuid: &str, now: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE ladder_names SET icon_at = ?2 WHERE puuid = ?1",
            params![puuid, now],
        )?;
        Ok(())
    }

    /// Stores a player's profile icon (the name row must exist).
    pub fn save_ladder_icon(&self, puuid: &str, icon_id: u32, now: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE ladder_names SET profile_icon_id = ?2, icon_at = ?3 WHERE puuid = ?1",
            params![puuid, icon_id, now],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(p: &str, tier: Tier, lp: u32) -> LadderRow {
        LadderRow {
            puuid: p.into(),
            tier,
            lp,
            wins: 10,
            losses: 5,
        }
    }

    #[test]
    fn replacing_a_tier_keeps_other_tiers_and_names_in_use() {
        let r = Repo::open(":memory:").unwrap();
        let s = LadderQueue::Solo;
        r.replace_ladder_tier(
            s,
            Tier::Challenger,
            &[row("a", Tier::Challenger, 900)],
            100,
            0,
        )
        .unwrap();
        r.replace_ladder_tier(s, Tier::Master, &[row("b", Tier::Master, 100)], 100, 0)
            .unwrap();
        r.save_ladder_name("a", "Nom", "EUW", 50).unwrap();
        r.save_ladder_name("gone", "Parti", "EUW", 50).unwrap();
        r.save_ladder_icon("a", 7, 60).unwrap();
        // New Challenger list without "a": its row goes, Master stays; the
        // stale name of a player in no list is purged, "a"'s name too (old, unused).
        r.replace_ladder_tier(
            s,
            Tier::Challenger,
            &[row("c", Tier::Challenger, 800)],
            200,
            100,
        )
        .unwrap();
        let mut ps: Vec<String> = r
            .ladder_rows(s)
            .unwrap()
            .into_iter()
            .map(|x| x.puuid)
            .collect();
        ps.sort();
        assert_eq!(ps, ["b", "c"]);
        assert!(r.ladder_names(s).unwrap().is_empty());
        assert_eq!(r.ladder_fetched_at(s, Tier::Challenger).unwrap(), Some(200));
        assert_eq!(r.ladder_fetched_at(s, Tier::Grandmaster).unwrap(), None);
        assert_eq!(r.ladder_updated_at(s).unwrap(), Some(100));
        assert_eq!(r.ladder_updated_at(LadderQueue::Flex).unwrap(), None);
    }

    #[test]
    fn names_keep_their_icon_when_renewed() {
        let r = Repo::open(":memory:").unwrap();
        let s = LadderQueue::Solo;
        r.replace_ladder_tier(
            s,
            Tier::Challenger,
            &[row("a", Tier::Challenger, 900)],
            1,
            0,
        )
        .unwrap();
        r.save_ladder_name("a", "Nom", "EUW", 5).unwrap();
        r.save_ladder_icon("a", 7, 6).unwrap();
        r.save_ladder_name("a", "Nouveau", "EUW", 9).unwrap();
        let n = &r.ladder_names(s).unwrap()["a"];
        assert_eq!(
            (n.game_name.as_str(), n.profile_icon_id),
            ("Nouveau", Some(7))
        );
    }
}

/// One ladder player's stored games on a champion and lane.
#[derive(Debug, Clone, PartialEq)]
pub struct LadderGames {
    pub puuid: String,
    pub champion_id: u32,
    pub role: Option<String>,
    pub games: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub kda_games: u32,
}

impl Repo {
    /// Stored solo games of the players of the `queue` ladder (no Riot call).
    pub fn ladder_apex_games(&self, queue: LadderQueue) -> Result<Vec<LadderGames>> {
        let all = "kills IS NOT NULL AND deaths IS NOT NULL AND assists IS NOT NULL";
        let conn = self.read();
        let mut st = conn.prepare_cached(&format!(
            "SELECT puuid, champion_id, role, COUNT(*),
                    CAST(TOTAL(kills) FILTER (WHERE {all}) AS INTEGER),
                    CAST(TOTAL(deaths) FILTER (WHERE {all}) AS INTEGER),
                    CAST(TOTAL(assists) FILTER (WHERE {all}) AS INTEGER),
                    COUNT(*) FILTER (WHERE {all})
             FROM apex_games
             WHERE puuid IN (SELECT puuid FROM ladder_entries WHERE queue = ?1)
             GROUP BY puuid, champion_id, role"
        ))?;
        let rows = st.query_map([queue.riot_name()], |r| {
            Ok(LadderGames {
                puuid: r.get(0)?,
                champion_id: r.get(1)?,
                role: r.get(2)?,
                games: r.get(3)?,
                kills: r.get(4)?,
                deaths: r.get(5)?,
                assists: r.get(6)?,
                kda_games: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Players with stored season games.
    pub fn season_puuids(&self) -> Result<HashSet<String>> {
        let conn = self.read();
        let mut st =
            conn.prepare_cached("SELECT DISTINCT puuid FROM season_games WHERE state = 1")?;
        let rows = st.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}
