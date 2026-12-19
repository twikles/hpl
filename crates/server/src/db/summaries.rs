//! Compact match summaries (profile history cache).

use hpl_shared::MatchSummary;
use rusqlite::{params, OptionalExtension};

use super::{from_json, json, Repo, Result};

impl Repo {
    /// Stores (or replaces) the compact form of a match-v5 body.
    pub fn put_match_summary(&self, m: &MatchSummary) -> Result<()> {
        self.lock().execute(
            "INSERT OR REPLACE INTO match_summaries(match_id, game_creation, body) VALUES(?1, ?2, ?3)",
            params![m.match_id, m.game_creation, json(m)?],
        )?;
        Ok(())
    }

    pub fn match_summary(&self, id: &str) -> Result<Option<MatchSummary>> {
        let body: Option<String> = self
            .lock()
            .query_row(
                "SELECT body FROM match_summaries WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        body.map(|b| from_json(&b)).transpose()
    }

    /// Stored summaries that include `puuid`, newest first, looking only at
    /// the `scan` most recent stored summaries (bounded cost: the date index
    /// is walked, nothing else is scanned). The flag is true when older
    /// summaries exist that were not looked at.
    pub fn summaries_of(&self, puuid: &str, scan: usize) -> Result<(Vec<MatchSummary>, bool)> {
        // `instr`, not LIKE: a puuid may contain `_`.
        let needle = format!("\"puuid\":\"{puuid}\"");
        let conn = self.lock();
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
        let found = bodies.iter().map(|b| from_json(b)).collect::<Result<_>>()?;
        Ok((found, stored > scan as i64))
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
