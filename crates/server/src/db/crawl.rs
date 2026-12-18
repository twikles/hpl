//! Crawler data: players, matches, bans and builds.

use hpl_shared::{Role, Skill, Tier, TierRange};
use rusqlite::{params, OptionalExtension, Row};

use super::{from_json, json, parse_role, patch_key, rank_bounds, role_str, Repo, Result};
use crate::types::BuildRow;

impl Repo {
    pub fn upsert_players(&self, p: &[(String, String)]) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        {
            let mut st = tx.prepare(
                "INSERT INTO players(puuid, tier) VALUES(?1, ?2)
                 ON CONFLICT(puuid) DO UPDATE SET tier = excluded.tier",
            )?;
            for (puuid, tier) in p {
                st.execute(params![puuid, tier])?;
            }
        }
        tx.commit()?;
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
            .query_row(
                "SELECT puuid FROM players WHERE tier = ?1
                 ORDER BY last_crawled_at IS NOT NULL, last_crawled_at ASC, puuid ASC
                 LIMIT 1",
                [tier.as_riot()],
                |r| r.get(0),
            )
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
        self.lock()
            .execute("INSERT OR IGNORE INTO matches(match_id) VALUES(?1)", [id])?;
        Ok(())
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
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO matches(match_id, patch, game_creation, tier_rank) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(match_id) DO UPDATE SET
               patch = excluded.patch, game_creation = excluded.game_creation,
               tier_rank = excluded.tier_rank",
            params![match_id, patch, game_creation, tier.rank()],
        )?;
        tx.execute("DELETE FROM bans WHERE match_id = ?1", [match_id])?;
        {
            let mut st = tx.prepare("INSERT INTO bans(match_id, champion_id) VALUES(?1, ?2)")?;
            for c in banned {
                st.execute(params![match_id, c])?;
            }
            let mut st = tx.prepare(
                "INSERT OR REPLACE INTO builds(match_id, patch, champion_id, role, win,
                   primary_style_id, sub_style_id, perk_ids, shard_ids, spells, start_items,
                   core_items, core_times_min, boots, skill_path, skill_max_order, tier_rank)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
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
                    json(&b.skill_max_order)?,
                    tier.rank(),
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn builds_for(
        &self,
        patch: &str,
        champion_id: u32,
        role: Option<Role>,
        bracket: impl Into<TierRange>,
    ) -> Result<Vec<BuildRow>> {
        let (lo, hi) = rank_bounds(bracket);
        let conn = self.lock();
        let mut sql = String::from(
            "SELECT match_id, patch, champion_id, role, win, primary_style_id, sub_style_id,
               perk_ids, shard_ids, spells, start_items, core_items, core_times_min, boots,
               skill_path, skill_max_order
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
        Ok(self.lock().query_row(
            "SELECT COUNT(*) FROM matches WHERE patch = ?1 AND tier_rank BETWEEN ?2 AND ?3",
            params![patch, lo, hi],
            |r| r.get(0),
        )?)
    }

    /// Matches of `patch` per tier, indexed by [`Tier::rank`].
    pub fn match_counts_by_tier(&self, patch: &str) -> Result<[u64; 10]> {
        let conn = self.lock();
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
        Ok(self.lock().query_row(
            "SELECT COUNT(*) FROM bans b JOIN matches m ON m.match_id = b.match_id
             WHERE m.patch = ?1 AND b.champion_id = ?2 AND m.tier_rank BETWEEN ?3 AND ?4",
            params![patch, champion_id, lo, hi],
            |r| r.get(0),
        )?)
    }

    pub fn most_played_role(
        &self,
        patch: &str,
        champion_id: u32,
        bracket: impl Into<TierRange>,
    ) -> Result<Option<Role>> {
        let (lo, hi) = rank_bounds(bracket);
        let s: Option<String> = self
            .lock()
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
    pub fn patches(&self) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut st = conn.prepare(
            "SELECT patch FROM matches WHERE patch IS NOT NULL
             UNION SELECT patch FROM builds",
        )?;
        let mut v = st
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        v.sort_by_key(|p| std::cmp::Reverse(patch_key(p)));
        Ok(v)
    }

    /// Removes matches (and their bans/builds) of every patch not in `keep`.
    /// Matches with a NULL patch (seen only) are kept.
    pub fn delete_patches_except(&self, keep: &[String]) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let all: Vec<String> = {
            let mut st = tx.prepare(
                "SELECT patch FROM matches WHERE patch IS NOT NULL
                 UNION SELECT patch FROM builds",
            )?;
            let v = st
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            v
        };
        for p in all.iter().filter(|p| !keep.contains(p)) {
            tx.execute(
                "DELETE FROM bans WHERE match_id IN (SELECT match_id FROM matches WHERE patch = ?1)",
                [p],
            )?;
            tx.execute("DELETE FROM builds WHERE patch = ?1", [p])?;
            tx.execute("DELETE FROM matches WHERE patch = ?1", [p])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn last_match_at(&self) -> Result<Option<i64>> {
        Ok(self
            .lock()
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
    })
}

fn decode(r: Raw) -> Result<BuildRow> {
    let [perk, shard, spells, start, core, times, path] = &r.json;
    Ok(BuildRow {
        role: parse_role(&r.role)?,
        perk_ids: from_json(perk)?,
        shard_ids: from_json(shard)?,
        spells: from_json(spells)?,
        start_items: from_json(start)?,
        core_items: from_json(core)?,
        core_times_min: from_json(times)?,
        skill_path: from_json::<Vec<Skill>>(path)?,
        skill_max_order: from_json(&r.skill_max_order)?,
        match_id: r.match_id,
        patch: r.patch,
        champion_id: r.champion_id,
        win: r.win,
        primary_style_id: r.primary_style_id,
        sub_style_id: r.sub_style_id,
        boots: r.boots,
    })
}
