//! Read-only figures about the crawl, for `/v1/meta`.

use hpl_shared::Tier;
use rusqlite::params;

use super::{Repo, Result};

impl Repo {
    /// Stored matches (with a patch, i.e. not only seen) whose game started
    /// at or after `since_ms`.
    pub fn matches_stored_since(&self, since_ms: i64) -> Result<u64> {
        Ok(self.lock().query_row(
            "SELECT COUNT(*) FROM matches WHERE patch IS NOT NULL AND game_creation >= ?1",
            params![since_ms],
            |r| r.get(0),
        )?)
    }

    /// Players never crawled yet, per tier (tiers without any are absent).
    pub fn pending_players_by_tier(&self) -> Result<Vec<(Tier, u64)>> {
        let conn = self.lock();
        let mut st = conn.prepare(
            "SELECT tier, COUNT(*) FROM players WHERE last_crawled_at IS NULL GROUP BY tier",
        )?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut out: Vec<(Tier, u64)> = rows
            .into_iter()
            .filter_map(|(t, n)| Tier::from_riot(&t).map(|t| (t, n)))
            .collect();
        out.sort_by_key(|(t, _)| t.rank());
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_pending_players_and_recent_matches() {
        let repo = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        repo.upsert_players(&[
            ("a".into(), "GOLD".into()),
            ("b".into(), "GOLD".into()),
            ("c".into(), "DIAMOND".into()),
        ])
        .unwrap();
        repo.mark_player_crawled("b", 1).unwrap();
        assert_eq!(
            repo.pending_players_by_tier().unwrap(),
            vec![(Tier::Gold, 1), (Tier::Diamond, 1)]
        );
        assert_eq!(repo.matches_stored_since(0).unwrap(), 0);
        repo.insert_match("EUW1_1", "14.1", Tier::Gold, 5_000, &[], &[])
            .unwrap();
        repo.insert_match("EUW1_2", "14.1", Tier::Gold, 9_000, &[], &[])
            .unwrap();
        repo.mark_match_seen("EUW1_3").unwrap();
        assert_eq!(repo.matches_stored_since(0).unwrap(), 2);
        assert_eq!(repo.matches_stored_since(6_000).unwrap(), 1);
        // The bound is inclusive.
        assert_eq!(repo.matches_stored_since(9_000).unwrap(), 1);
        assert_eq!(repo.matches_stored_since(9_001).unwrap(), 0);
    }
}
