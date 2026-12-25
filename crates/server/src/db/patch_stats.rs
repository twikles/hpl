//! Per-patch aggregates kept after a patch leaves the crawl window.
//!
//! [`Repo::archive_patches_except`] runs just before `delete_patches_except`
//! and writes, for every patch about to be purged, its games / wins / bans per
//! (champion, role, tier) plus the match count per tier. A patch is archived
//! once: after a purge cut short, running it again changes nothing.

use super::{Repo, Result};

impl Repo {
    /// Aggregates every patch not in `keep` and not archived yet; returns how
    /// many patches were archived.
    pub fn archive_patches_except(&self, keep: &[String]) -> Result<usize> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let old: Vec<String> = {
            let mut st = tx.prepare(
                "SELECT patch FROM matches WHERE patch IS NOT NULL
                 UNION SELECT patch FROM builds",
            )?;
            let v = st
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            v
        };
        // Already archived: its purge was cut short, and what is left of it
        // would shrink the figures. Totals are written with the archive.
        let archived: Vec<String> = {
            let mut st = tx.prepare("SELECT DISTINCT patch FROM patch_totals")?;
            let v = st
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            v
        };
        let old: Vec<&String> = old
            .iter()
            .filter(|p| !keep.contains(p) && !archived.contains(p))
            .collect();
        for p in &old {
            tx.execute("DELETE FROM patch_champion_stats WHERE patch = ?1", [p])?;
            tx.execute("DELETE FROM patch_totals WHERE patch = ?1", [p])?;
            tx.execute(
                "INSERT INTO patch_champion_stats(patch, champion_id, role, tier_rank, games, wins, bans)
                 SELECT patch, champion_id, role, tier_rank, COUNT(*), SUM(win), 0
                 FROM builds WHERE patch = ?1 GROUP BY champion_id, role, tier_rank",
                [p],
            )?;
            // Bans have no role: rows with role = ''.
            tx.execute(
                "INSERT INTO patch_champion_stats(patch, champion_id, role, tier_rank, games, wins, bans)
                 SELECT m.patch, b.champion_id, '', m.tier_rank, 0, 0, COUNT(*)
                 FROM bans b JOIN matches m ON m.match_id = b.match_id
                 WHERE m.patch = ?1 GROUP BY b.champion_id, m.tier_rank",
                [p],
            )?;
            tx.execute(
                "INSERT INTO patch_totals(patch, tier_rank, matches)
                 SELECT patch, tier_rank, COUNT(*) FROM matches
                 WHERE patch = ?1 GROUP BY tier_rank",
                [p],
            )?;
        }
        tx.commit()?;
        Ok(old.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::BuildRow;
    use hpl_shared::{Role, Skill, Tier};

    fn row(m: &str, patch: &str, champ: u32, role: Role, win: bool) -> BuildRow {
        BuildRow {
            match_id: m.into(),
            patch: patch.into(),
            champion_id: champ,
            role,
            win,
            primary_style_id: 8100,
            sub_style_id: 8300,
            perk_ids: vec![8112, 8126, 8138, 8135, 8345, 8347],
            shard_ids: vec![5008, 5008, 5002],
            spells: [4, 14],
            start_items: vec![1055],
            core_items: vec![6655],
            core_times_min: vec![9],
            boots: None,
            skill_path: vec![Skill::Q],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: Default::default(),
        }
    }

    fn put(r: &Repo, m: &str, patch: &str, tier: Tier, champ: u32, win: bool, bans: &[u32]) {
        r.insert_match(
            m,
            patch,
            tier,
            1,
            &[row(m, patch, champ, Role::Mid, win)],
            bans,
        )
        .unwrap();
    }

    fn stats(r: &Repo, patch: &str) -> Vec<(u32, String, u8, u64, u64, u64)> {
        let conn = r.lock();
        let mut st = conn
            .prepare(
                "SELECT champion_id, role, tier_rank, games, wins, bans FROM patch_champion_stats
                 WHERE patch = ?1 ORDER BY champion_id, role, tier_rank",
            )
            .unwrap();
        let v = st
            .query_map([patch], |x| {
                Ok((
                    x.get(0)?,
                    x.get(1)?,
                    x.get(2)?,
                    x.get(3)?,
                    x.get(4)?,
                    x.get(5)?,
                ))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        v
    }

    #[test]
    fn purged_patch_leaves_aggregates_equal_to_the_deleted_rows() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "a", "26.8", Tier::Gold, 1, true, &[7]);
        put(&r, "b", "26.8", Tier::Gold, 1, false, &[7, 8]);
        put(&r, "c", "26.8", Tier::Diamond, 1, true, &[]);
        put(&r, "d", "26.8", Tier::Gold, 2, true, &[]);
        put(&r, "e", "26.10", Tier::Gold, 1, true, &[7]);
        let keep = ["26.10".to_string()];
        assert_eq!(r.archive_patches_except(&keep).unwrap(), 1);
        r.delete_patches_except(&keep).unwrap();
        assert_eq!(r.patches().unwrap(), vec!["26.10"]);
        let g = Tier::Gold.rank();
        let d = Tier::Diamond.rank();
        assert_eq!(
            stats(&r, "26.8"),
            vec![
                (1, "mid".into(), g, 2, 1, 0),
                (1, "mid".into(), d, 1, 1, 0),
                (2, "mid".into(), g, 1, 1, 0),
                (7, String::new(), g, 0, 0, 2),
                (8, String::new(), g, 0, 0, 1),
            ]
        );
        // Sums equal the deleted rows: 4 builds, 3 wins, 3 bans.
        let (games, wins, bans): (u64, u64, u64) = r
            .lock()
            .query_row(
                "SELECT SUM(games), SUM(wins), SUM(bans) FROM patch_champion_stats WHERE patch = '26.8'",
                [],
                |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)),
            )
            .unwrap();
        assert_eq!((games, wins, bans), (4, 3, 3));
        let totals: u64 = r
            .lock()
            .query_row(
                "SELECT SUM(matches) FROM patch_totals WHERE patch = '26.8'",
                [],
                |x| x.get(0),
            )
            .unwrap();
        assert_eq!(totals, 4);
        // The kept patch is not archived.
        assert!(stats(&r, "26.10").is_empty());
    }

    #[test]
    fn archiving_twice_gives_the_same_result() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "a", "26.8", Tier::Gold, 1, true, &[7]);
        let keep = ["26.10".to_string()];
        r.archive_patches_except(&keep).unwrap();
        let first = stats(&r, "26.8");
        r.archive_patches_except(&keep).unwrap();
        assert_eq!(stats(&r, "26.8"), first);
        // Once purged, nothing is left to archive: the aggregate survives.
        r.delete_patches_except(&keep).unwrap();
        assert_eq!(r.archive_patches_except(&keep).unwrap(), 0);
        assert_eq!(stats(&r, "26.8"), first);
    }

    #[test]
    fn a_purge_cut_short_does_not_shrink_the_archive() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "a", "26.8", Tier::Gold, 1, true, &[7]);
        put(&r, "b", "26.8", Tier::Gold, 1, false, &[7]);
        let keep = ["26.10".to_string()];
        r.archive_patches_except(&keep).unwrap();
        let first = stats(&r, "26.8");
        // The process is killed during the purge: one game is already gone.
        r.lock()
            .execute_batch(
                "DELETE FROM builds WHERE match_id = 'a'; DELETE FROM matches WHERE match_id = 'a';",
            )
            .unwrap();
        r.archive_patches_except(&keep).unwrap();
        assert_eq!(stats(&r, "26.8"), first);
    }
}
