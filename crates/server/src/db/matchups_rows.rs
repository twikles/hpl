//! Lane duels from the stored games: the opponent of a player is the player
//! of the same match and the same role who lost when he won (and conversely).
//! No team column is needed (it is arbitrary on rows stored before v4).

use hpl_shared::{Role, TierRange};
use rusqlite::params;

use super::{rank_bounds, role_str, Repo, Result};

/// Games of the champion against one opponent champion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuelCount {
    pub opponent_id: u32,
    pub games: u64,
    pub wins: u64,
}

impl Repo {
    /// Duels of `champion_id` in `role` on `patch` in `range`, per opponent.
    /// Index use: `idx_builds_tier` for the champion's rows, the primary key
    /// `(match_id, champion_id)` for the opponents.
    pub fn duel_counts(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<DuelCount>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.lock();
        let mut st = conn.prepare_cached(
            "SELECT b.champion_id, COUNT(*), SUM(a.win)
             FROM builds a JOIN builds b
               ON b.match_id = a.match_id AND b.role = a.role AND b.win <> a.win
             WHERE a.patch = ?1 AND a.champion_id = ?2 AND a.role = ?3
               AND a.tier_rank BETWEEN ?4 AND ?5
             GROUP BY b.champion_id",
        )?;
        let rows = st
            .query_map(params![patch, champion_id, role_str(role), lo, hi], |r| {
                Ok(DuelCount {
                    opponent_id: r.get(0)?,
                    games: r.get(1)?,
                    wins: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
}
