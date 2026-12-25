//! Compact match summaries (profile history cache).

use hpl_shared::MatchSummary;
use rusqlite::{params, OptionalExtension};

use super::{from_json, json, Repo, Result};

/// Custom games (queue 0, and 31xx for those of the game's tools): never
/// stored, never served.
pub fn is_custom(queue_id: u32) -> bool {
    queue_id == 0 || (3100..3200).contains(&queue_id)
}

/// The stored games [`is_custom`] refuses.
const CUSTOM_IDS: &str = "SELECT match_id FROM match_summaries
    WHERE json_extract(body, '$.queueId') = 0
       OR json_extract(body, '$.queueId') BETWEEN 3100 AND 3199";

impl Repo {
    /// Stores (or replaces) the compact form of a match-v5 body. Nothing is
    /// kept of a custom game, or of a game with an erased player.
    pub fn put_match_summary(&self, m: &MatchSummary) -> Result<()> {
        if is_custom(m.queue_id) {
            return Ok(());
        }
        // One statement: the admin command may erase from its own process.
        self.lock().execute(
            "INSERT OR REPLACE INTO match_summaries(match_id, game_creation, body)
             SELECT ?1, ?2, ?3 WHERE NOT EXISTS (
               SELECT 1 FROM forgotten_puuids
               WHERE instr(?3, '\"puuid\":\"' || puuid || '\"') > 0)",
            params![m.match_id, m.game_creation, json(m)?],
        )?;
        Ok(())
    }

    pub fn match_summary(&self, id: &str) -> Result<Option<MatchSummary>> {
        let body: Option<String> = self
            .read()
            .query_row(
                "SELECT body FROM match_summaries WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        let stored: Option<MatchSummary> = body.map(|b| from_json(&b)).transpose()?;
        Ok(stored.filter(|m| !is_custom(m.queue_id)))
    }

    /// Stored summaries that include `puuid`, newest first, looking only at
    /// the `scan` most recent stored summaries (bounded cost: the date index
    /// is walked, nothing else is scanned). The flag is true when older
    /// summaries exist that were not looked at.
    pub fn summaries_of(&self, puuid: &str, scan: usize) -> Result<(Vec<MatchSummary>, bool)> {
        // `instr`, not LIKE: a puuid may contain `_`.
        let needle = format!("\"puuid\":\"{puuid}\"");
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT body FROM (SELECT body FROM match_summaries
                               ORDER BY game_creation DESC LIMIT ?2)
             WHERE instr(body, ?1) > 0",
        )?;
        let bodies = st
            .query_map(params![needle, scan as i64], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(st);
        let stored: i64 = conn.query_row(
            "SELECT COUNT(*) FROM (SELECT 1 FROM match_summaries LIMIT ?1)",
            [scan as i64 + 1],
            |r| r.get(0),
        )?;
        drop(conn);
        let mut found: Vec<MatchSummary> =
            bodies.iter().map(|b| from_json(b)).collect::<Result<_>>()?;
        found.retain(|m| !is_custom(m.queue_id));
        Ok((found, stored > scan as i64))
    }

    /// Deletes what an older server stored of custom games.
    pub fn delete_custom_games(&self) -> Result<usize> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for table in ["match_timelines", "early_deaths"] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE match_id IN ({CUSTOM_IDS})"),
                [],
            )?;
        }
        tx.execute(
            "DELETE FROM season_games
             WHERE queue_id = 0 OR queue_id BETWEEN 3100 AND 3199",
            [],
        )?;
        let deleted = tx.execute(
            &format!("DELETE FROM match_summaries WHERE match_id IN ({CUSTOM_IDS})"),
            [],
        )?;
        tx.commit()?;
        Ok(deleted)
    }

    /// Drops at most `limit` stored summaries of games started before
    /// `before_ms` (oldest first, through the date index). Call until it
    /// returns less than `limit`; the lock is released between calls.
    pub fn prune_match_summaries(&self, before_ms: i64, limit: usize) -> Result<usize> {
        Ok(self.lock().execute(
            "DELETE FROM match_summaries WHERE match_id IN (
               SELECT match_id FROM match_summaries
               WHERE game_creation < ?1 ORDER BY game_creation LIMIT ?2)",
            params![before_ms, limit as i64],
        )?)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{LpPoint, MatchSummary};

    use crate::db::Repo;

    fn summary(id: &str, queue: u32, puuids: &[&str]) -> MatchSummary {
        let participants: Vec<_> = puuids
            .iter()
            .map(|p| {
                serde_json::json!({"puuid": p, "gameName": "N", "tagLine": "T",
                "championId": 1, "championName": "Annie", "teamId": 100, "win": true,
                "kills": 0, "deaths": 0, "assists": 0, "cs": 0, "gold": 0, "damage": 0,
                "championLevel": 1, "role": null, "items": [], "spells": [0, 0], "keystone": 0,
                "secondaryStyle": 0})
            })
            .collect();
        serde_json::from_value(serde_json::json!({"matchId": id, "queueId": queue,
            "gameCreation": 5, "durationS": 1800, "remake": false,
            "participants": participants}))
        .unwrap()
    }

    #[test]
    fn custom_games_are_never_stored_and_old_ones_are_neither_served_nor_kept() {
        let repo = Repo::open(":memory:").unwrap();
        for (id, queue) in [("zero", 0), ("tool", 3140), ("first", 3100)] {
            repo.put_match_summary(&summary(id, queue, &["a"])).unwrap();
            assert_eq!(repo.match_summary(id).unwrap(), None, "{id}");
        }
        // Stored by an older server.
        let old = summary("old", 0, &["a"]);
        repo.lock()
            .execute(
                "INSERT INTO match_summaries(match_id, game_creation, body) VALUES('old', 5, ?1)",
                [serde_json::to_string(&old).unwrap()],
            )
            .unwrap();
        repo.put_match_summary(&summary("ranked", 420, &["a"]))
            .unwrap();
        assert_eq!(repo.match_summary("old").unwrap(), None);
        let (mine, _) = repo.summaries_of("a", 100).unwrap();
        assert_eq!(mine.len(), 1);
        assert_eq!(repo.delete_custom_games().unwrap(), 1);
        assert!(repo.match_summary("ranked").unwrap().is_some());
    }

    /// The admin command erases from its own process while the server runs.
    #[test]
    fn a_player_erased_while_the_server_runs_is_not_written_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hpl.db").to_str().unwrap().to_string();
        let server = Repo::open(&path).unwrap();
        server
            .put_match_summary(&summary("M1", 420, &["gone", "b"]))
            .unwrap();
        server.touch_tracked("gone", 1).unwrap();
        let admin = Repo::open(&path).unwrap();
        crate::admin::forget(&admin, "gone").unwrap();

        server
            .put_match_summary(&summary("M2", 420, &["b", "gone"]))
            .unwrap();
        server.touch_tracked("gone", 2).unwrap();
        let point = LpPoint {
            at: 2,
            tier: "GOLD".into(),
            division: "I".into(),
            lp: 1,
            wins: 1,
            losses: 1,
        };
        assert!(!server.record_lp("gone", &point, 0).unwrap());
        server.save_ladder_name("gone", "N", "T", 2).unwrap();
        server
            .save_pro_game(&crate::db::ProGameRow {
                match_id: "M2",
                puuid: "gone",
                played_at_ms: 2,
                champion_id: 1,
                role: None,
                body: None,
            })
            .unwrap();
        assert_eq!(server.match_summary("M1").unwrap(), None);
        assert_eq!(server.match_summary("M2").unwrap(), None);
        assert!(server.tracked_since(0).unwrap().is_empty());
        assert!(server.lp_history("gone").unwrap().is_empty());
        assert!(!server.has_pro_game("M2", "gone").unwrap());
        let names: i64 = server
            .lock()
            .query_row("SELECT COUNT(*) FROM ladder_names", [], |r| r.get(0))
            .unwrap();
        assert_eq!(names, 0);
    }
}
