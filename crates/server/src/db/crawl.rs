//! Crawler data: players, matches, bans and builds.

use hpl_shared::{Role, Skill, Tier, TierRange};
use rusqlite::{params, OptionalExtension, Row};

use super::{from_json, json, parse_role, patch_key, rank_bounds, role_str, Repo, Result};
use crate::types::{BuildExtra, BuildRow};

/// Matches deleted per transaction when a patch leaves the window.
const PATCH_DELETE_BATCH: usize = 500;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Bans of one champion on a patch within a rank range. `CROSS JOIN` makes SQLite
/// keep this order: its own choice went through the matches of the rank first.
const BAN_COUNT_SQL: &str =
    "SELECT COUNT(*) FROM bans b CROSS JOIN matches m ON m.match_id = b.match_id
     WHERE m.patch = ?1 AND b.champion_id = ?2 AND m.tier_rank BETWEEN ?3 AND ?4";

/// Least recently crawled player of a tier, never crawled (NULL) first.
const NEXT_PLAYER_SQL: &str = "SELECT puuid FROM players WHERE tier = ?1
     ORDER BY last_crawled_at ASC, puuid ASC
     LIMIT 1";

impl Repo {
    pub fn upsert_players(&self, p: &[(String, String)]) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        {
            let mut st = tx.prepare(
                // Players erased with `forget` are not queued again.
                "INSERT INTO players(puuid, tier, seen_at)
                 SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?1)
                 ON CONFLICT(puuid) DO UPDATE SET tier = excluded.tier, seen_at = excluded.seen_at",
            )?;
            let seen_at = now_ms() / 1000;
            for (puuid, tier) in p {
                st.execute(params![puuid, tier, seen_at])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Forgets the players no seed round has listed for `ttl_s` seconds, so
    /// that a tier they left stops being credited with their games. Counted
    /// from the newest listing, not from now: after an outage nothing expires
    /// before a round has run again. Rows without a date (written by an older
    /// binary) get one and their full delay.
    pub fn expire_players(&self, ttl_s: i64) -> Result<usize> {
        let conn = self.lock();
        conn.execute(
            "UPDATE players SET seen_at = ?1 WHERE seen_at IS NULL",
            [now_ms() / 1000],
        )?;
        Ok(conn.execute(
            "DELETE FROM players WHERE seen_at < (SELECT MAX(seen_at) FROM players) - ?1",
            [ttl_s],
        )?)
    }

    /// What the crawler keeps from one process to the next.
    pub fn crawler_state(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .lock()
            .query_row(
                "SELECT value FROM crawler_state WHERE key = ?1",
                [key],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn set_crawler_state(&self, key: &str, value: &str) -> Result<()> {
        self.lock().execute(
            "INSERT INTO crawler_state(key, value) VALUES(?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn next_player(&self) -> Result<Option<String>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                "SELECT puuid FROM players
                 ORDER BY last_crawled_at IS NOT NULL, last_crawled_at ASC, puuid ASC
                 LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Least recently crawled player of `tier` (never crawled first).
    pub fn next_player_in(&self, tier: Tier) -> Result<Option<String>> {
        let conn = self.lock();
        Ok(conn
            .query_row(NEXT_PLAYER_SQL, [tier.as_riot()], |r| r.get(0))
            .optional()?)
    }

    pub fn mark_player_crawled(&self, puuid: &str, at: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE players SET last_crawled_at = ?2 WHERE puuid = ?1",
            params![puuid, at],
        )?;
        Ok(())
    }

    pub fn has_match(&self, id: &str) -> Result<bool> {
        Ok(self
            .lock()
            .query_row(
                "SELECT 1 FROM matches WHERE match_id = ?1",
                [id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    pub fn mark_match_seen(&self, id: &str) -> Result<()> {
        self.lock().execute(
            "INSERT OR IGNORE INTO matches(match_id, seen_at) VALUES(?1, ?2)",
            params![id, now_ms()],
        )?;
        Ok(())
    }

    /// Drops at most `limit` matches that were only seen (`seen_at` is set
    /// until `insert_match` fills them in) before `before_ms`, oldest first,
    /// through the date index.
    /// Call until it returns less than `limit`; the lock is released between calls.
    pub fn purge_seen_matches(&self, before_ms: i64, limit: usize) -> Result<usize> {
        Ok(self.lock().execute(
            "DELETE FROM matches WHERE match_id IN (
               SELECT match_id FROM matches
               WHERE seen_at < ?1 ORDER BY seen_at LIMIT ?2)",
            params![before_ms, limit as i64],
        )?)
    }

    pub fn insert_match(
        &self,
        match_id: &str,
        patch: &str,
        tier: Tier,
        game_creation: i64,
        builds: &[BuildRow],
        banned: &[u32],
    ) -> Result<()> {
        let none = crate::studio::GameFigures::default();
        self.insert_match_with_studio(match_id, patch, tier, game_creation, builds, banned, &none)
    }

    /// [`Repo::insert_match`] that also adds the game to the Chiffres page sums.
    #[allow(clippy::too_many_arguments)]
    pub fn insert_match_with_studio(
        &self,
        match_id: &str,
        patch: &str,
        tier: Tier,
        game_creation: i64,
        builds: &[BuildRow],
        banned: &[u32],
        studio: &crate::studio::GameFigures,
    ) -> Result<()> {
        self.insert_crawled_match(
            match_id,
            patch,
            tier,
            game_creation,
            builds,
            banned,
            studio,
            &[],
        )
    }

    /// [`Repo::insert_match`] with what only the crawler has: the Chiffres page
    /// figures and the players of the game (kept for those of the apex
    /// ladder). Both are written in the same transaction, and only the first
    /// time the match is stored.
    #[allow(clippy::too_many_arguments)]
    pub fn insert_crawled_match(
        &self,
        match_id: &str,
        patch: &str,
        tier: Tier,
        game_creation: i64,
        builds: &[BuildRow],
        banned: &[u32],
        studio: &crate::studio::GameFigures,
        apex: &[crate::otp::ApexPlayer],
    ) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        // Asked before the upsert: a match stored again adds nothing more.
        let stored: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM matches WHERE match_id = ?1 AND patch IS NOT NULL)",
            [match_id],
            |r| r.get(0),
        )?;
        if !stored {
            super::studio::add_figures(&tx, patch, tier.rank(), game_creation, studio)?;
            super::damage::add_damage(&tx, patch, studio)?;
            super::otp::add_apex(&tx, match_id, patch, game_creation, apex)?;
        }
        tx.execute(
            "INSERT INTO matches(match_id, patch, game_creation, tier_rank) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(match_id) DO UPDATE SET
               patch = excluded.patch, game_creation = excluded.game_creation,
               tier_rank = excluded.tier_rank, seen_at = NULL",
            params![match_id, patch, game_creation, tier.rank()],
        )?;
        tx.execute("DELETE FROM bans WHERE match_id = ?1", [match_id])?;
        // Stored again, a match replaces what it said, players included.
        tx.execute("DELETE FROM builds WHERE match_id = ?1", [match_id])?;
        {
            let mut st = tx.prepare("INSERT INTO bans(match_id, champion_id) VALUES(?1, ?2)")?;
            // Both teams may ban the same champion: the game counts once.
            for (i, c) in banned.iter().enumerate() {
                if !banned[..i].contains(c) {
                    st.execute(params![match_id, c])?;
                }
            }
            let mut st = tx.prepare(
                "INSERT OR REPLACE INTO builds(match_id, patch, champion_id, role, win,
                   primary_style_id, sub_style_id, perk_ids, shard_ids, spells, start_items,
                   core_items, core_times_min, boots, skill_path, skill_max_order, tier_rank,
                   team_id, duration_s, queue_id, platform, kills, deaths, assists, cs, gold,
                   damage, vision_score, damage_taken, skill_order_known)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,
                   ?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30)",
            )?;
            for b in builds {
                st.execute(params![
                    b.match_id,
                    b.patch,
                    b.champion_id,
                    role_str(b.role),
                    b.win,
                    b.primary_style_id,
                    b.sub_style_id,
                    json(&b.perk_ids)?,
                    json(&b.shard_ids)?,
                    json(&b.spells)?,
                    json(&b.start_items)?,
                    json(&b.core_items)?,
                    json(&b.core_times_min)?,
                    b.boots,
                    json(&b.skill_path)?,
                    json(&b.skill_max_order.unwrap_or([Skill::Q, Skill::W, Skill::E]))?,
                    tier.rank(),
                    b.extra.team_id,
                    b.extra.duration_s,
                    b.extra.queue_id,
                    b.extra.platform,
                    b.extra.kills,
                    b.extra.deaths,
                    b.extra.assists,
                    b.extra.cs,
                    b.extra.gold,
                    b.extra.damage,
                    b.extra.vision_score,
                    b.extra.damage_taken,
                    b.skill_max_order.is_some(),
                ])?;
            }
        }
        tx.commit()?;
        drop(conn);
        // A patch the cache does not know yet: the list must be read again.
        let mut cache = self.patches_cache();
        if cache
            .as_ref()
            .is_some_and(|c| !c.iter().any(|p| p == patch))
        {
            *cache = None;
        }
        Ok(())
    }

    fn patches_cache(&self) -> std::sync::MutexGuard<'_, Option<Vec<String>>> {
        self.patches_cache.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn builds_for(
        &self,
        patch: &str,
        champion_id: u32,
        role: Option<Role>,
        bracket: impl Into<TierRange>,
    ) -> Result<Vec<BuildRow>> {
        self.builds_matching(patch, champion_id, role, bracket.into(), None)
    }

    /// [`Repo::builds_for`] in the matches lost or won against `opponent` in
    /// the same lane.
    pub fn builds_against(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        bracket: TierRange,
        opponent: u32,
    ) -> Result<Vec<BuildRow>> {
        self.builds_matching(patch, champion_id, Some(role), bracket, Some(opponent))
    }

    fn builds_matching(
        &self,
        patch: &str,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
        opponent: Option<u32>,
    ) -> Result<Vec<BuildRow>> {
        let (lo, hi) = rank_bounds(bracket);
        let conn = self.read();
        let mut sql = String::from(
            "SELECT match_id, patch, champion_id, role, win, primary_style_id, sub_style_id,
               perk_ids, shard_ids, spells, start_items, core_items, core_times_min, boots,
               skill_path, skill_max_order,
               team_id, duration_s, queue_id, platform, kills, deaths, assists, cs, gold,
               damage, vision_score, damage_taken, skill_order_known
             FROM builds WHERE patch = ?1 AND champion_id = ?2 AND tier_rank BETWEEN ?3 AND ?4",
        );
        let mut args: Vec<Box<dyn rusqlite::ToSql>> = vec![
            Box::new(patch.to_string()),
            Box::new(champion_id),
            Box::new(lo),
            Box::new(hi),
        ];
        if let Some(r) = role {
            sql.push_str(" AND role = ?5");
            args.push(Box::new(role_str(r)));
        }
        if let Some(opponent) = opponent {
            args.push(Box::new(opponent));
            sql.push_str(&format!(
                " AND EXISTS(SELECT 1 FROM builds o WHERE o.match_id = builds.match_id
                   AND o.champion_id = ?{} AND o.role = builds.role AND o.win <> builds.win)",
                args.len()
            ));
        }
        sql.push_str(" ORDER BY match_id");
        let mut st = conn.prepare(&sql)?;
        let raw = st
            .query_map(rusqlite::params_from_iter(args.iter()), read_raw)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        raw.into_iter().map(decode).collect()
    }

    /// Matches of `patch` in `bracket`.
    pub fn match_count(&self, patch: &str, bracket: impl Into<TierRange>) -> Result<u64> {
        let (lo, hi) = rank_bounds(bracket);
        Ok(self.read().query_row(
            "SELECT COUNT(*) FROM matches WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3",
            params![patch, lo, hi],
            |r| r.get(0),
        )?)
    }

    /// Matches of `patch` per tier, indexed by [`Tier::rank`].
    pub fn match_counts_by_tier(&self, patch: &str) -> Result<[u64; 10]> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT tier_rank, COUNT(*) FROM matches WHERE patch = ?1 GROUP BY tier_rank",
        )?;
        let rows = st
            .query_map([patch], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u64>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut out = [0u64; 10];
        for (rank, n) in rows {
            if let Some(slot) = usize::try_from(rank).ok().and_then(|i| out.get_mut(i)) {
                *slot += n;
            }
        }
        Ok(out)
    }

    pub fn ban_count(
        &self,
        patch: &str,
        champion_id: u32,
        bracket: impl Into<TierRange>,
    ) -> Result<u64> {
        let (lo, hi) = rank_bounds(bracket);
        Ok(self
            .read()
            .query_row(BAN_COUNT_SQL, params![patch, champion_id, lo, hi], |r| {
                r.get(0)
            })?)
    }

    pub fn most_played_role(
        &self,
        patch: &str,
        champion_id: u32,
        bracket: impl Into<TierRange>,
    ) -> Result<Option<Role>> {
        let (lo, hi) = rank_bounds(bracket);
        let s: Option<String> = self
            .read()
            .query_row(
                "SELECT role FROM builds
                 WHERE patch = ?1 AND champion_id = ?2 AND tier_rank BETWEEN ?3 AND ?4
                 GROUP BY role ORDER BY COUNT(*) DESC, role ASC LIMIT 1",
                params![patch, champion_id, lo, hi],
                |r| r.get(0),
            )
            .optional()?;
        s.as_deref().map(parse_role).transpose()
    }

    /// Patches that have matches or builds, newest first (numeric major.minor).
    /// Cached; the cache is dropped when a match of an unknown patch is stored
    /// and when patches are deleted.
    pub fn patches(&self) -> Result<Vec<String>> {
        if let Some(hit) = self.patches_cache().as_ref() {
            return Ok(hit.clone());
        }
        let conn = self.lock();
        let mut st = conn.prepare(
            "SELECT patch FROM matches WHERE patch IS NOT NULL
             UNION SELECT patch FROM builds",
        )?;
        let mut v = st
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        v.sort_by_key(|p| std::cmp::Reverse(patch_key(p)));
        drop(st);
        // Stored while the connection is still locked: a concurrent insert
        // (which drops the cache after committing) cannot be overwritten.
        *self.patches_cache() = Some(v.clone());
        Ok(v)
    }

    /// Removes matches (and their bans/builds) of every patch not in `keep`.
    /// Matches with a NULL patch (seen only) are kept. Deleted by batches of
    /// [`PATCH_DELETE_BATCH`] matches, the lock released between batches so
    /// requests are never blocked for the whole purge; freed pages are then
    /// returned to the file.
    pub fn delete_patches_except(&self, keep: &[String]) -> Result<()> {
        let all: Vec<String> = {
            let conn = self.lock();
            let mut st = conn.prepare(
                "SELECT patch FROM matches WHERE patch IS NOT NULL
                 UNION SELECT patch FROM builds
                 UNION SELECT patch FROM studio_since
                 UNION SELECT patch FROM apex_games
                 UNION SELECT patch FROM damage_sums",
            )?;
            let v = st
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            v
        };
        let mut deleted = false;
        for p in all.iter().filter(|p| !keep.contains(p)) {
            deleted = true;
            loop {
                let mut conn = self.lock();
                let tx = conn.transaction()?;
                let ids: Vec<String> = {
                    let mut st =
                        tx.prepare("SELECT match_id FROM matches WHERE patch = ?1 LIMIT ?2")?;
                    let v = st
                        .query_map(params![p, PATCH_DELETE_BATCH], |r| r.get(0))?
                        .collect::<rusqlite::Result<Vec<String>>>()?;
                    v
                };
                for id in &ids {
                    tx.execute("DELETE FROM bans WHERE match_id = ?1", [id])?;
                    tx.execute("DELETE FROM builds WHERE match_id = ?1", [id])?;
                    tx.execute("DELETE FROM matches WHERE match_id = ?1", [id])?;
                }
                let last = ids.len() < PATCH_DELETE_BATCH;
                if last {
                    // Builds left without a match row.
                    tx.execute("DELETE FROM builds WHERE patch = ?1", [p])?;
                    for table in [
                        "live_picks",
                        "live_bans",
                        "live_duos",
                        "studio_sums",
                        "studio_since",
                        "apex_games",
                        "damage_sums",
                    ] {
                        tx.execute(&format!("DELETE FROM {table} WHERE patch = ?1"), [p])?;
                    }
                }
                tx.commit()?;
                if last {
                    break;
                }
            }
        }
        *self.patches_cache() = None;
        if deleted {
            self.incremental_vacuum(10_000)?;
        }
        Ok(())
    }

    pub fn last_match_at(&self) -> Result<Option<i64>> {
        Ok(self
            .read()
            .query_row("SELECT MAX(game_creation) FROM matches", [], |r| r.get(0))?)
    }
}

struct Raw {
    match_id: String,
    patch: String,
    champion_id: u32,
    role: String,
    win: bool,
    primary_style_id: u32,
    sub_style_id: u32,
    json: [String; 7],
    boots: Option<u32>,
    skill_max_order: String,
    /// `NULL` on rows stored before the flag: their order is not trusted.
    skill_order_known: Option<bool>,
    extra: BuildExtra,
}

fn read_raw(r: &Row) -> rusqlite::Result<Raw> {
    Ok(Raw {
        match_id: r.get(0)?,
        patch: r.get(1)?,
        champion_id: r.get(2)?,
        role: r.get(3)?,
        win: r.get(4)?,
        primary_style_id: r.get(5)?,
        sub_style_id: r.get(6)?,
        json: [
            r.get(7)?,
            r.get(8)?,
            r.get(9)?,
            r.get(10)?,
            r.get(11)?,
            r.get(12)?,
            r.get(14)?,
        ],
        boots: r.get(13)?,
        skill_max_order: r.get(15)?,
        skill_order_known: r.get(28)?,
        extra: BuildExtra {
            team_id: r.get(16)?,
            duration_s: r.get(17)?,
            queue_id: r.get(18)?,
            platform: r.get(19)?,
            kills: r.get(20)?,
            deaths: r.get(21)?,
            assists: r.get(22)?,
            cs: r.get(23)?,
            gold: r.get(24)?,
            damage: r.get(25)?,
            vision_score: r.get(26)?,
            damage_taken: r.get(27)?,
        },
    })
}

fn decode(r: Raw) -> Result<BuildRow> {
    let [perk, shard, spells, start, core, times, path] = &r.json;
    let skill_path = from_json::<Vec<Skill>>(path)?;
    // A row stored before the flag may carry a default order: not read.
    let skill_max_order = match r.skill_order_known {
        Some(true) => Some(from_json(&r.skill_max_order)?),
        _ => None,
    };
    Ok(BuildRow {
        role: parse_role(&r.role)?,
        perk_ids: from_json(perk)?,
        shard_ids: from_json(shard)?,
        spells: from_json(spells)?,
        start_items: from_json(start)?,
        core_items: from_json(core)?,
        core_times_min: from_json(times)?,
        skill_path,
        skill_max_order,
        match_id: r.match_id,
        patch: r.patch,
        champion_id: r.champion_id,
        win: r.win,
        primary_style_id: r.primary_style_id,
        sub_style_id: r.sub_style_id,
        boots: r.boots,
        extra: r.extra,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(r: &Repo, sql: &str) -> String {
        let conn = r.lock();
        let mut st = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
        // Unbound parameters are NULL: the plan does not depend on their value.
        let mut rows = st.raw_query();
        let mut out = Vec::new();
        while let Some(row) = rows.next().unwrap() {
            out.push(row.get::<_, String>(3).unwrap());
        }
        out.join(" | ")
    }

    #[test]
    fn build_extra_columns_round_trip() {
        let r = Repo::open(":memory:").unwrap();
        let mut b = BuildRow {
            match_id: "EUW1_9".into(),
            patch: "26.10".into(),
            champion_id: 103,
            role: Role::Mid,
            win: true,
            primary_style_id: 8100,
            sub_style_id: 8200,
            perk_ids: vec![1],
            shard_ids: vec![2],
            spells: [4, 14],
            start_items: vec![],
            core_items: vec![],
            core_times_min: vec![],
            boots: None,
            skill_path: vec![],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: BuildExtra {
                team_id: Some(100),
                duration_s: Some(1800),
                queue_id: Some(420),
                platform: Some("euw1".into()),
                kills: Some(1),
                deaths: Some(2),
                assists: Some(3),
                cs: Some(4),
                gold: Some(5),
                damage: Some(6),
                vision_score: Some(7),
                damage_taken: Some(8),
            },
        };
        r.insert_match("EUW1_9", "26.10", Tier::Diamond, 1, &[b.clone()], &[])
            .unwrap();
        let got = r
            .builds_for("26.10", 103, Some(Role::Mid), hpl_shared::Bracket::Diamond)
            .unwrap();
        assert_eq!(got, [b.clone()]);
        b.extra = BuildExtra::default();
        r.insert_match("EUW1_9", "26.10", Tier::Diamond, 1, &[b.clone()], &[])
            .unwrap();
        let got = r
            .builds_for("26.10", 103, Some(Role::Mid), hpl_shared::Bracket::Diamond)
            .unwrap();
        assert_eq!(got, [b]);
    }

    #[test]
    fn lookups_use_the_new_indexes() {
        let r = Repo::open(":memory:").unwrap();
        let ban = plan(&r, "SELECT COUNT(*) FROM bans WHERE champion_id = 7");
        assert!(ban.contains("idx_bans_champion"), "{ban}");
        // Read from the champion's bans, then each match by its key: the other
        // order reads all those bans again for every match of the rank (22 s).
        let count = plan(&r, BAN_COUNT_SQL);
        assert!(
            count.starts_with("SEARCH b USING INDEX idx_bans_champion"),
            "{count}"
        );
        let seen = plan(
            &r,
            "SELECT match_id FROM matches WHERE seen_at < 5 ORDER BY seen_at LIMIT 8",
        );
        assert!(seen.contains("idx_matches_seen"), "{seen}");
    }

    #[test]
    fn patches_are_cached_and_refreshed_on_a_new_patch_or_a_purge() {
        let r = Repo::open(":memory:").unwrap();
        let put = |id: &str, patch: &str| {
            r.insert_match(id, patch, Tier::Gold, 1, &[], &[]).unwrap();
        };
        put("a", "26.9");
        assert_eq!(r.patches().unwrap(), ["26.9"]);
        // Served from the cache: a write behind the repo's back is not seen.
        r.lock()
            .execute("UPDATE matches SET patch = '1.1' WHERE match_id = 'a'", [])
            .unwrap();
        assert_eq!(r.patches().unwrap(), ["26.9"]);
        // A match of an already known patch keeps the cache...
        put("b", "26.9");
        assert_eq!(r.patches().unwrap(), ["26.9"]);
        // ...a new patch drops it.
        put("c", "26.10");
        assert_eq!(r.patches().unwrap(), ["26.10", "26.9", "1.1"]);
        r.delete_patches_except(&["26.10".to_string()]).unwrap();
        assert_eq!(r.patches().unwrap(), ["26.10"]);
    }

    #[test]
    fn seen_matches_without_patch_are_purged_in_batches() {
        let r = Repo::open(":memory:").unwrap();
        for i in 0..5 {
            r.mark_match_seen(&format!("old{i}")).unwrap();
        }
        r.lock()
            .execute("UPDATE matches SET seen_at = 10", [])
            .unwrap();
        r.mark_match_seen("fresh").unwrap();
        r.insert_match("full", "26.9", Tier::Gold, 1, &[], &[])
            .unwrap();
        assert_eq!(r.purge_seen_matches(1000, 3).unwrap(), 3);
        assert_eq!(r.purge_seen_matches(1000, 3).unwrap(), 2);
        assert_eq!(r.purge_seen_matches(1000, 3).unwrap(), 0);
        assert!(r.has_match("fresh").unwrap());
        assert!(r.has_match("full").unwrap());
        assert!(!r.has_match("old0").unwrap());
        // Seen, then filled in: no longer a seen-only entry, never purged.
        r.mark_match_seen("x").unwrap();
        r.lock()
            .execute("UPDATE matches SET seen_at = 10 WHERE match_id = 'x'", [])
            .unwrap();
        r.insert_match("x", "26.9", Tier::Gold, 1, &[], &[])
            .unwrap();
        assert_eq!(r.purge_seen_matches(1000, 3).unwrap(), 0);
        assert!(r.has_match("x").unwrap());
    }

    #[test]
    fn the_order_of_a_row_stored_before_the_flag_is_not_read() {
        let r = Repo::open(":memory:").unwrap();
        r.lock()
            .execute_batch(
                "INSERT INTO builds(match_id, patch, champion_id, role, win, primary_style_id,
                   sub_style_id, perk_ids, shard_ids, spells, start_items, core_items,
                   core_times_min, skill_path, skill_max_order, tier_rank)
                 VALUES('m', '26.9', 1, 'mid', 1, 1, 2, '[]', '[]', '[4,14]', '[]', '[]', '[]',
                   '[]', '[\"Q\",\"W\",\"E\"]', 6)",
            )
            .unwrap();
        let rows = r
            .builds_for("26.9", 1, None, hpl_shared::Bracket::Diamond)
            .unwrap();
        assert_eq!(rows[0].skill_max_order, None);
    }

    #[test]
    fn players_no_longer_listed_expire_after_the_delay() {
        let r = Repo::open(":memory:").unwrap();
        r.upsert_players(&[
            ("gone".into(), "GOLD".into()),
            ("kept".into(), "GOLD".into()),
            ("old".into(), "GOLD".into()),
        ])
        .unwrap();
        r.lock()
            .execute_batch(
                "UPDATE players SET seen_at = seen_at - 2000 WHERE puuid = 'gone';
                 UPDATE players SET seen_at = NULL WHERE puuid = 'old';",
            )
            .unwrap();
        assert_eq!(r.expire_players(1000).unwrap(), 1);
        let left: i64 = r
            .lock()
            .query_row(
                "SELECT COUNT(*) FROM players WHERE puuid IN ('kept', 'old')
                 AND seen_at IS NOT NULL",
                [],
                |x| x.get(0),
            )
            .unwrap();
        assert_eq!(left, 2);
        // An outage ages every listing alike: nobody goes.
        r.lock()
            .execute("UPDATE players SET seen_at = 10", [])
            .unwrap();
        assert_eq!(r.expire_players(1000).unwrap(), 0);
    }

    #[test]
    fn the_next_player_of_a_tier_is_read_from_the_index() {
        let r = Repo::open(":memory:").unwrap();
        let next = plan(&r, NEXT_PLAYER_SQL);
        assert!(next.contains("idx_players_tier"), "{next}");
        assert!(!next.contains("TEMP B-TREE"), "{next}");
    }
}
