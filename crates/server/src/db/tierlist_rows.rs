//! Per-patch champion figures for the tier list: from the live tables while
//! the patch is in the crawl window, from the archive (`patch_champion_stats`,
//! `patch_totals`; bans on `role = ''`) once it has been purged.

use std::collections::HashMap;

use hpl_shared::{Role, TierRange};
use rusqlite::params;

use super::{parse_role, rank_bounds, role_str, Repo, Result};

/// Games and wins of one champion in one role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoleCount {
    pub champion_id: u32,
    pub role: Role,
    pub games: u64,
    pub wins: u64,
}

/// What the tier list needs of one patch in one rank range.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PatchFigures {
    /// Matches of the patch in the range (denominator of pick and ban rates).
    pub matches: u64,
    pub picks: Vec<RoleCount>,
    pub bans: HashMap<u32, u64>,
}

/// Picks and wins of a patch still crawled, from the prepared totals.
const PICKS_SQL: &str = "SELECT champion_id, role, SUM(games), SUM(wins) FROM live_picks
     WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3 AND (?4 IS NULL OR role = ?4)
     GROUP BY champion_id, role HAVING SUM(games) > 0";
/// Bans of a patch still crawled.
const BANS_SQL: &str = "SELECT champion_id, SUM(bans) FROM live_bans
     WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3
     GROUP BY champion_id HAVING SUM(bans) > 0";

impl Repo {
    /// Patches kept only as aggregates, newest data included.
    pub fn archived_patches(&self) -> Result<Vec<String>> {
        let conn = self.read();
        let mut st = conn.prepare("SELECT DISTINCT patch FROM patch_totals")?;
        let v = st
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(v)
    }

    /// Cost: the live path is linear in the patch's `builds` rows (about 35 ms
    /// at 21 000 rows) and holds the repository lock meanwhile; watch it as
    /// the base grows (the answers are cached for 10 minutes).
    ///
    /// Figures of `patch` in `range` (one `role` or all), read from the live
    /// tables when the patch is still stored, else from the archive.
    pub fn patch_figures(
        &self,
        patch: &str,
        range: impl Into<TierRange>,
        role: Option<Role>,
    ) -> Result<PatchFigures> {
        let (lo, hi) = rank_bounds(range);
        let role = role.map(role_str);
        let reader = self.read();
        // One snapshot: picks, bans and matches of the same moment.
        let conn = reader.unchecked_transaction()?;
        let live = conn
            .prepare_cached("SELECT 1 FROM matches WHERE patch = ?1 LIMIT 1")?
            .exists([patch])?;
        let (picks_sql, bans_sql, matches_sql) = if live {
            (
                PICKS_SQL,
                BANS_SQL,
                "SELECT COUNT(*) FROM matches WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3",
            )
        } else {
            (
                "SELECT champion_id, role, SUM(games), SUM(wins) FROM patch_champion_stats
                 WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3 AND role <> ''
                   AND (?4 IS NULL OR role = ?4)
                 GROUP BY champion_id, role",
                "SELECT champion_id, SUM(bans) FROM patch_champion_stats
                 WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3 AND role = ''
                 GROUP BY champion_id",
                "SELECT COALESCE(SUM(matches), 0) FROM patch_totals
                 WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3",
            )
        };
        let raw = conn
            .prepare_cached(picks_sql)?
            .query_map(params![patch, lo, hi, role], |r| {
                Ok((
                    r.get::<_, u32>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, u64>(2)?,
                    r.get::<_, u64>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut picks = Vec::with_capacity(raw.len());
        for (champion_id, role, games, wins) in raw {
            picks.push(RoleCount {
                champion_id,
                role: parse_role(&role)?,
                games,
                wins,
            });
        }
        let bans = conn
            .prepare_cached(bans_sql)?
            .query_map(params![patch, lo, hi], |r| {
                Ok((r.get::<_, u32>(0)?, r.get::<_, u64>(1)?))
            })?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        let matches = conn
            .prepare_cached(matches_sql)?
            .query_row(params![patch, lo, hi], |r| r.get(0))?;
        Ok(PatchFigures {
            matches,
            picks,
            bans,
        })
    }
}
