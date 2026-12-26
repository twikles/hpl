//! Figures once collected on ARAM and Flex games (`mode_matches`, `mode_picks`,
//! `mode_choices`), without any player identifier. Nothing is added any more:
//! what is left goes with its patch.

use rusqlite::params_from_iter;

use super::{Repo, Result};

impl Repo {
    /// Drops the figures of the patches not in `allowed`, and the ids of their
    /// games once older than the crawl looks back.
    pub fn purge_modes(&self, allowed: &[String], before_ms: i64) -> Result<()> {
        // No patch known: nothing to compare with, keep everything.
        if allowed.is_empty() {
            return Ok(());
        }
        let marks = vec!["?"; allowed.len()].join(",");
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for table in ["mode_picks", "mode_choices"] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE patch NOT IN ({marks})"),
                params_from_iter(allowed),
            )?;
        }
        tx.execute(
            &format!(
                "DELETE FROM mode_matches WHERE patch NOT IN ({marks}) AND created < {before_ms}"
            ),
            params_from_iter(allowed),
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_left_goes_with_its_patch_or_a_full_purge() {
        let repo = Repo::open(":memory:").unwrap();
        repo.lock()
            .execute_batch(
                "INSERT INTO mode_matches VALUES('old', 440, '26.8', 10, 1),
                   ('late', 440, '26.8', 900, 1), ('new', 440, '26.10', 10, 1);
                 INSERT INTO mode_picks VALUES(440, '26.8', 1, 'mid', 1, 1, 0),
                   (440, '26.10', 1, 'mid', 1, 1, 0);",
            )
            .unwrap();
        let count = |table: &str| -> i64 {
            repo.lock()
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap()
        };
        repo.purge_modes(&["26.10".into()], 500).unwrap();
        assert_eq!((count("mode_matches"), count("mode_picks")), (2, 1));
        repo.purge_all().unwrap();
        assert_eq!((count("mode_matches"), count("mode_picks")), (0, 0));
    }
}
