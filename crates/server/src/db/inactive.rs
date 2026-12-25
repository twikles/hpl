//! What is kept about people goes once unused for [`INACTIVE_KEEP_DAYS`].

use rusqlite::params;

use super::{Repo, Result};

pub const INACTIVE_KEEP_DAYS: i64 = 365;

impl Repo {
    /// Followed players nobody looked at, their LP points, and the devices
    /// not seen, for [`INACTIVE_KEEP_DAYS`]. Returns the rows deleted.
    pub fn purge_inactive(&self, now_ms: i64) -> Result<usize> {
        let before_ms = now_ms.saturating_sub(INACTIVE_KEEP_DAYS * 86_400_000);
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        // The curve goes with the follow (a player still followed keeps all of
        // it); points without one go by their own age.
        let mut deleted = tx.execute(
            "DELETE FROM lp_snapshots WHERE puuid IN (
                 SELECT puuid FROM tracked_players WHERE last_viewed_at < ?1)
               OR (puuid NOT IN (SELECT puuid FROM tracked_players)
                 AND puuid IN (SELECT puuid FROM lp_snapshots
                               GROUP BY puuid HAVING MAX(at) < ?1))",
            params![before_ms],
        )?;
        deleted += tx.execute(
            "DELETE FROM tracked_players WHERE last_viewed_at < ?1",
            [before_ms],
        )?;
        // Devices are dated in seconds.
        deleted += tx.execute(
            "DELETE FROM devices WHERE last_seen_at < ?1",
            [before_ms / 1000],
        )?;
        tx.commit()?;
        Ok(deleted)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::LpPoint;

    use super::*;

    const DAY_MS: i64 = 86_400_000;

    #[test]
    fn players_and_devices_unused_for_a_year_are_purged() {
        let r = Repo::open(":memory:").unwrap();
        let now = 1000 * DAY_MS;
        let (old, recent) = (now - 366 * DAY_MS, now - 364 * DAY_MS);
        let point = |at| LpPoint {
            at,
            tier: "GOLD".into(),
            division: "I".into(),
            lp: 1,
            wins: 1,
            losses: 1,
        };
        // Gone, back recently (old points kept), and followed without points.
        for (who, seen) in [("gone", old), ("back", recent)] {
            r.record_lp(who, &point(old), 0).unwrap();
            r.touch_tracked(who, seen).unwrap();
        }
        r.record_lp("orphan", &point(old), 0).unwrap();
        // Read in the week after the last look: goes with the follow.
        r.record_lp("gone", &point(recent), 0).unwrap();
        r.record_lp("fresh", &point(recent), 0).unwrap();
        r.add_device(&"a".repeat(64), "old", old / 1000).unwrap();
        r.add_device(&"b".repeat(64), "recent", recent / 1000)
            .unwrap();
        r.purge_inactive(now).unwrap();
        assert_eq!(r.tracked_since(0).unwrap(), ["back"]);
        let points = |who| r.lp_history(who).unwrap().len();
        assert_eq!(
            (
                points("gone"),
                points("orphan"),
                points("back"),
                points("fresh")
            ),
            (0, 0, 1, 1)
        );
        let left: Vec<String> = r.devices().unwrap().into_iter().map(|d| d.name).collect();
        assert_eq!(left, ["recent"]);
    }
}
