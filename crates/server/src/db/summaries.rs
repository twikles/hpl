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
