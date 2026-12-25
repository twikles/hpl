//! LP history snapshots and tracked players.

use hpl_shared::LpPoint;
use rusqlite::{params, OptionalExtension, Row};

use super::{Repo, Result};

/// Most LP points returned for one player (the newest ones).
const LP_POINTS_MAX: u32 = 500;

impl Repo {
    /// Records a solo/duo LP snapshot. Skipped (returns `false`) when it equals
    /// the player's latest snapshot taken less than `dedupe_ms` earlier.
    pub fn record_lp(&self, puuid: &str, p: &LpPoint, dedupe_ms: i64) -> Result<bool> {
        let conn = self.lock();
        let latest = conn
            .query_row(
                "SELECT at, tier, division, lp, wins, losses FROM lp_snapshots
                 WHERE puuid = ?1 ORDER BY at DESC LIMIT 1",
                [puuid],
                read_lp,
            )
            .optional()?;
        if let Some(l) = latest {
            let same = (&l.tier, &l.division, l.lp, l.wins, l.losses)
                == (&p.tier, &p.division, p.lp, p.wins, p.losses);
            if same && p.at.saturating_sub(l.at) < dedupe_ms {
                return Ok(false);
            }
        }
        conn.execute(
            "INSERT INTO lp_snapshots(puuid, at, tier, division, lp, wins, losses)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
             WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?1)",
            params![puuid, p.at, p.tier, p.division, p.lp, p.wins, p.losses],
        )?;
        Ok(conn.changes() > 0)
    }

    /// Solo/duo LP snapshots of `puuid`, oldest first (the newest 500).
    pub fn lp_history(&self, puuid: &str) -> Result<Vec<LpPoint>> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT at, tier, division, lp, wins, losses FROM lp_snapshots
             WHERE puuid = ?1 ORDER BY at DESC LIMIT ?2",
        )?;
        let mut v = st
            .query_map(params![puuid, LP_POINTS_MAX], read_lp)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        v.reverse();
        Ok(v)
    }

    /// Notes that someone looked at this player's profile (LP refresh list).
    pub fn touch_tracked(&self, puuid: &str, at_ms: i64) -> Result<()> {
        self.lock().execute(
            "INSERT INTO tracked_players(puuid, last_viewed_at) SELECT ?1, ?2
             WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?1)
             ON CONFLICT(puuid) DO UPDATE SET last_viewed_at = excluded.last_viewed_at",
            params![puuid, at_ms],
        )?;
        Ok(())
    }

    /// [`Repo::tracked_since`], the latest viewed first.
    pub fn tracked_latest_first(&self, since_ms: i64) -> Result<Vec<String>> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT puuid FROM tracked_players WHERE last_viewed_at >= ?1
             ORDER BY last_viewed_at DESC, puuid",
        )?;
        let v = st
            .query_map([since_ms], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(v)
    }

    /// Players whose profile was viewed at or after `since_ms`.
    pub fn tracked_since(&self, since_ms: i64) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut st = conn.prepare(
            "SELECT puuid FROM tracked_players WHERE last_viewed_at >= ?1 ORDER BY puuid",
        )?;
        let v = st
            .query_map([since_ms], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(v)
    }
}

fn read_lp(r: &Row) -> rusqlite::Result<LpPoint> {
    Ok(LpPoint {
        at: r.get(0)?,
        tier: r.get(1)?,
        division: r.get(2)?,
        lp: r.get(3)?,
        wins: r.get(4)?,
        losses: r.get(5)?,
    })
}
