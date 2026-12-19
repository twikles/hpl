//! Erasure: everything stored about one player, or everything from Riot.

use rusqlite::params;

use super::{Repo, Result};

/// Rows removed by [`Repo::forget_puuid`].
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ForgetReport {
    pub summaries: usize,
    pub lp_snapshots: usize,
    pub tracked: usize,
    pub crawl_queue: usize,
}

impl Repo {
    /// Deletes what identifies `puuid`: the match summaries it appears in
    /// (they hold the names of all ten players), its LP snapshots, its
    /// "viewed" entry and its crawl-queue entry. `builds`/`matches`/`bans`
    /// carry no player identity (only champions and match ids), so they stay.
    pub fn forget_puuid(&self, puuid: &str) -> Result<ForgetReport> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        // `instr`, not LIKE: a puuid may contain `_`, a LIKE wildcard.
        let needle = format!("\"puuid\":\"{puuid}\"");
        let report = ForgetReport {
            summaries: tx.execute(
                "DELETE FROM match_summaries WHERE instr(body, ?1) > 0",
                params![needle],
            )?,
            lp_snapshots: tx.execute("DELETE FROM lp_snapshots WHERE puuid = ?1", [puuid])?,
            tracked: tx.execute("DELETE FROM tracked_players WHERE puuid = ?1", [puuid])?,
            crawl_queue: tx.execute("DELETE FROM players WHERE puuid = ?1", [puuid])?,
        };
        tx.commit()?;
        Ok(report)
    }

    /// Deletes every table's content that came from the Riot API. The schema
    /// and `user_version` are kept. Call [`Repo::vacuum`] afterwards to shrink
    /// the file (kept apart: its failure must not look like a failed purge).
    pub fn purge_all(&self) -> Result<()> {
        {
            let mut conn = self.lock();
            let tx = conn.transaction()?;
            for table in [
                "match_summaries",
                "lp_snapshots",
                "tracked_players",
                "players",
                "bans",
                "builds",
                "matches",
                // Aggregates kept per patch (P2-02): derived from Riot data too.
                "patch_champion_stats",
                "patch_totals",
            ] {
                tx.execute_batch(&format!("DELETE FROM {table}"))?;
            }
            tx.commit()?;
        }
        *self.patches_cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
        Ok(())
    }

    /// Rebuilds the file to its minimal size.
    pub fn vacuum(&self) -> Result<()> {
        self.lock().execute_batch("VACUUM")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{LpPoint, MatchParticipant, MatchSummary, Tier};

    use super::*;

    fn summary(id: &str, puuids: &[&str]) -> MatchSummary {
        let mut m: MatchSummary = serde_json::from_value(serde_json::json!({
            "matchId": id, "queueId": 420, "gameCreation": 5, "durationS": 1800,
            "remake": false, "participants": []
        }))
        .unwrap();
        m.participants = puuids
            .iter()
            .map(|p| {
                let mut x: MatchParticipant = serde_json::from_value(serde_json::json!({
                    "puuid": p, "gameName": "N", "tagLine": "T", "championId": 1,
                    "championName": "A", "championLevel": 1, "teamId": 100, "role": null,
                    "win": true, "kills": 0, "deaths": 0, "assists": 0, "cs": 0, "gold": 0,
                    "damage": 0, "items": [], "spells": [0, 0], "keystone": 0,
                    "secondaryStyle": 0
                }))
                .unwrap();
                x.puuid = p.to_string();
                x
            })
            .collect();
        m
    }

    fn lp() -> LpPoint {
        LpPoint {
            at: 1,
            tier: "GOLD".into(),
            division: "II".into(),
            lp: 10,
            wins: 1,
            losses: 1,
        }
    }

    fn count(r: &Repo, table: &str) -> i64 {
        r.lock()
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap()
    }

    fn fill(r: &Repo) {
        r.put_match_summary(&summary("M1", &["a_b", "other"]))
            .unwrap();
        r.put_match_summary(&summary("M2", &["axb", "other"]))
            .unwrap();
        for p in ["a_b", "axb"] {
            r.record_lp(p, &lp(), 0).unwrap();
            r.touch_tracked(p, 1).unwrap();
        }
        r.upsert_players(&[("a_b".into(), "GOLD".into()), ("axb".into(), "GOLD".into())])
            .unwrap();
        r.insert_match("M1", "26.10", Tier::Gold, 5, &[], &[1])
            .unwrap();
    }

    #[test]
    fn forget_removes_one_puuid_everywhere_and_nothing_else() {
        let r = Repo::open(":memory:").unwrap();
        fill(&r);
        let report = r.forget_puuid("a_b").unwrap();
        assert_eq!(
            report,
            ForgetReport {
                summaries: 1,
                lp_snapshots: 1,
                tracked: 1,
                crawl_queue: 1
            }
        );
        assert!(r.match_summary("M1").unwrap().is_none());
        assert!(r.lp_history("a_b").unwrap().is_empty());
        assert!(r.tracked_since(0).unwrap() == ["axb"]);
        // `_` is not a wildcard: the look-alike player is untouched.
        assert!(r.match_summary("M2").unwrap().is_some());
        assert_eq!(r.lp_history("axb").unwrap().len(), 1);
        assert_eq!(count(&r, "players"), 1);
        assert_eq!(count(&r, "matches"), 1);
        // Database still consistent; forgetting again is a no-op.
        assert_eq!(r.forget_puuid("a_b").unwrap(), ForgetReport::default());
        let ok: String = r
            .lock()
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
    }

    #[test]
    fn a_puuid_prefix_does_not_delete_another_players_summaries() {
        let r = Repo::open(":memory:").unwrap();
        r.put_match_summary(&summary("M1", &["abcdef"])).unwrap();
        assert_eq!(r.forget_puuid("abc").unwrap(), ForgetReport::default());
        assert_eq!(r.forget_puuid("bcdef").unwrap(), ForgetReport::default());
        assert!(r.match_summary("M1").unwrap().is_some());
        assert_eq!(r.forget_puuid("abcdef").unwrap().summaries, 1);
    }

    #[test]
    fn purge_all_empties_every_table_and_keeps_the_schema() {
        let r = Repo::open(":memory:").unwrap();
        fill(&r);
        r.lock()
            .execute_batch(
                "INSERT INTO patch_champion_stats VALUES('26.9', 1, 'mid', 4, 10, 5, 0);
                 INSERT INTO patch_totals VALUES('26.9', 4, 10);",
            )
            .unwrap();
        r.patches().unwrap();
        r.purge_all().unwrap();
        // Every table of the schema, so a table added later cannot be missed.
        let tables: Vec<String> = {
            let conn = r.lock();
            let mut st = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
                .unwrap();
            st.query_map([], |x| x.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        assert!(tables.iter().any(|t| t == "patch_totals"), "{tables:?}");
        for t in &tables {
            assert_eq!(count(&r, t), 0, "{t}");
        }
        assert!(r.patches().unwrap().is_empty());
        // Usable afterwards.
        r.put_match_summary(&summary("M3", &["z"])).unwrap();
        assert!(r.match_summary("M3").unwrap().is_some());
    }
}
