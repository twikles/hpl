//! Erasure: everything stored about one player, or everything from Riot.

use rusqlite::params;

use super::{Repo, Result};

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Rows removed by [`Repo::forget_puuid`].
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ForgetReport {
    pub summaries: usize,
    pub lp_snapshots: usize,
    pub tracked: usize,
    pub crawl_queue: usize,
    pub ladder_entries: usize,
    pub ladder_names: usize,
}

impl Repo {
    /// Deletes what identifies `puuid`: the match summaries it appears in
    /// (they hold the names of all ten players), its LP snapshots, its
    /// "viewed" entry, its crawl-queue entry and its ladder rows and name,
    /// then records it in `forgotten_puuids` so the crawler and the ladder
    /// task do not bring it back. `builds`/`matches`/`bans`
    /// carry no player identity (only champions and match ids), so they stay.
    pub fn forget_puuid(&self, puuid: &str) -> Result<ForgetReport> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        // `instr`, not LIKE: a puuid may contain `_`, a LIKE wildcard.
        let needle = format!("\"puuid\":\"{puuid}\"");
        // Before the summaries: they tell which games the player was in.
        tx.execute(
            "DELETE FROM match_timelines WHERE match_id IN (
               SELECT match_id FROM match_summaries WHERE instr(body, ?1) > 0)",
            params![needle],
        )?;
        tx.execute(
            "DELETE FROM early_deaths WHERE match_id IN (
               SELECT match_id FROM match_summaries WHERE instr(body, ?1) > 0)",
            params![needle],
        )?;
        let report = ForgetReport {
            summaries: tx.execute(
                "DELETE FROM match_summaries WHERE instr(body, ?1) > 0",
                params![needle],
            )?,
            lp_snapshots: tx.execute("DELETE FROM lp_snapshots WHERE puuid = ?1", [puuid])?,
            tracked: tx.execute("DELETE FROM tracked_players WHERE puuid = ?1", [puuid])?,
            crawl_queue: tx.execute("DELETE FROM players WHERE puuid = ?1", [puuid])?,
            ladder_entries: tx.execute("DELETE FROM ladder_entries WHERE puuid = ?1", [puuid])?,
            ladder_names: tx.execute("DELETE FROM ladder_names WHERE puuid = ?1", [puuid])?,
        };
        // The trigger on `forgotten_puuids` only fires the first time.
        tx.execute("DELETE FROM apex_games WHERE puuid = ?1", [puuid])?;
        let pros: Vec<(String, String)> = tx
            .prepare("SELECT name, tag FROM pro_accounts WHERE puuid = ?1")?
            .query_map([puuid], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        tx.execute("DELETE FROM pro_games WHERE puuid = ?1", [puuid])?;
        tx.execute("DELETE FROM pro_accounts WHERE puuid = ?1", [puuid])?;
        tx.execute("DELETE FROM season_players WHERE puuid = ?1", [puuid])?;
        tx.execute("DELETE FROM season_games WHERE puuid = ?1", [puuid])?;
        tx.execute(
            "INSERT OR IGNORE INTO forgotten_puuids(puuid, forgotten_at) VALUES(?1, ?2)",
            params![puuid, now_ms()],
        )?;
        // After the trigger above, which drops every row of the puuid.
        for (name, tag) in pros {
            tx.execute(
                "INSERT OR REPLACE INTO pro_accounts(name, tag, puuid, state, checked_at, polled_at)
                 VALUES(?1, ?2, NULL, 2, ?3, 0)",
                params![name, tag, now_ms()],
            )?;
        }
        tx.commit()?;
        Ok(report)
    }

    /// Whether one of these players asked to be erased.
    pub fn any_forgotten(&self, puuids: &[&str]) -> Result<bool> {
        let conn = self.read();
        let mut st = conn.prepare("SELECT 1 FROM forgotten_puuids WHERE puuid = ?1")?;
        for puuid in puuids {
            if st.exists([puuid])? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Deletes every table's content that came from the Riot API. The
    /// exclusion list `forgotten_puuids` is kept on purpose: it is not Riot
    /// content, and emptying it would let erased players come back. The schema
    /// and `user_version` are kept. Call [`Repo::vacuum`] afterwards to shrink
    /// the file (kept apart: its failure must not look like a failed purge).
    pub fn purge_all(&self) -> Result<()> {
        {
            let mut conn = self.lock();
            let tx = conn.transaction()?;
            for table in [
                "match_summaries",
                "match_timelines",
                "early_deaths",
                "lp_snapshots",
                "tracked_players",
                "players",
                "bans",
                "builds",
                "matches",
                // Emptied by the triggers of the three above: only zeros left.
                "live_picks",
                "live_bans",
                "live_duos",
                // Aggregates kept per patch (P2-02): derived from Riot data too.
                "patch_champion_stats",
                "patch_totals",
                // Ladder cache: public Riot lists and the names resolved from them.
                "ladder_entries",
                "ladder_fetched",
                "ladder_names",
                "season_players",
                "season_games",
                // Data Studio sums: derived from Riot data, no player in them.
                "studio_sums",
                "studio_since",
                "damage_sums",
                // Games of the apex players: keyed by puuid.
                "apex_games",
                "pro_games",
                "pro_accounts",
                "mode_matches",
                "mode_picks",
                "mode_choices",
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
    use hpl_shared::{LadderQueue, LpPoint, MatchParticipant, MatchSummary, Tier};

    use crate::db::LadderRow;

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
        for p in ["a_b", "axb"] {
            r.replace_ladder_tier(
                LadderQueue::Solo,
                Tier::Challenger,
                &[
                    LadderRow {
                        puuid: "a_b".into(),
                        tier: Tier::Challenger,
                        lp: 900,
                        wins: 1,
                        losses: 1,
                    },
                    LadderRow {
                        puuid: "axb".into(),
                        tier: Tier::Challenger,
                        lp: 800,
                        wins: 1,
                        losses: 1,
                    },
                ],
                1,
                0,
            )
            .unwrap();
            r.save_ladder_name(p, "Nom", "EUW", 1).unwrap();
        }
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
                crawl_queue: 1,
                ladder_entries: 1,
                ladder_names: 1,
            }
        );
        // The ladder keeps the look-alike only, and an erased player is not
        // brought back by a new read of the public lists or by the crawler.
        let rows = r.ladder_rows(LadderQueue::Solo).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].puuid, "axb");
        r.replace_ladder_tier(
            LadderQueue::Solo,
            Tier::Challenger,
            &[LadderRow {
                puuid: "a_b".into(),
                tier: Tier::Challenger,
                lp: 1,
                wins: 0,
                losses: 0,
            }],
            2,
            0,
        )
        .unwrap();
        assert!(r.ladder_rows(LadderQueue::Solo).unwrap().is_empty());
        r.upsert_players(&[("a_b".into(), "GOLD".into())]).unwrap();
        assert_eq!(count(&r, "players"), 1); // only "axb"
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
        r.forget_puuid("zz").unwrap();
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
        for t in tables
            .iter()
            // Devices are not Riot data.
            .filter(|t| !["forgotten_puuids", "schema_compat", "devices"].contains(&t.as_str()))
        {
            assert_eq!(count(&r, t), 0, "{t}");
        }
        // Kept on purpose (see `purge_all`).
        assert_eq!(count(&r, "forgotten_puuids"), 1);
        assert!(r.patches().unwrap().is_empty());
        // Usable afterwards.
        r.put_match_summary(&summary("M3", &["z"])).unwrap();
        assert!(r.match_summary("M3").unwrap().is_some());
    }
}
