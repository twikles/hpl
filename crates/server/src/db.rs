use std::sync::{Mutex, MutexGuard};

use hpl_shared::{LpPoint, MatchSummary, Role, Skill, Tier, TierRange};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::de::DeserializeOwned;

use crate::types::BuildRow;

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, DbError>;

/// Tables. `tier_rank` is the [`Tier::rank`] of the game (0 = IRON …
/// 9 = CHALLENGER). A game's tier is the tier of the crawled player whose
/// match list it came from — an approximation: matchmaking pairs players of
/// similar MMR, so the ten players are mostly in or near that tier.
/// `builds.tier_rank` duplicates `matches.tier_rank` so the stats lookup stays
/// on one index.
const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS players(
  puuid TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  last_crawled_at INTEGER NULL
);
CREATE TABLE IF NOT EXISTS matches(
  match_id TEXT PRIMARY KEY,
  patch TEXT NULL,
  game_creation INTEGER NULL,
  tier_rank INTEGER NOT NULL DEFAULT 6
);
CREATE TABLE IF NOT EXISTS bans(
  match_id TEXT NOT NULL,
  champion_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS builds(
  match_id TEXT NOT NULL,
  patch TEXT NOT NULL,
  champion_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  win INTEGER NOT NULL,
  primary_style_id INTEGER NOT NULL,
  sub_style_id INTEGER NOT NULL,
  perk_ids TEXT NOT NULL,
  shard_ids TEXT NOT NULL,
  spells TEXT NOT NULL,
  start_items TEXT NOT NULL,
  core_items TEXT NOT NULL,
  core_times_min TEXT NOT NULL,
  boots INTEGER NULL,
  skill_path TEXT NOT NULL,
  skill_max_order TEXT NOT NULL,
  tier_rank INTEGER NOT NULL DEFAULT 6,
  PRIMARY KEY(match_id, champion_id)
);
CREATE TABLE IF NOT EXISTS match_summaries(
  match_id TEXT PRIMARY KEY,
  game_creation INTEGER NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_summaries_created ON match_summaries(game_creation);
CREATE TABLE IF NOT EXISTS lp_snapshots(
  puuid TEXT NOT NULL,
  at INTEGER NOT NULL,
  tier TEXT NOT NULL,
  division TEXT NOT NULL,
  lp INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  losses INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lp_puuid ON lp_snapshots(puuid, at);
CREATE TABLE IF NOT EXISTS tracked_players(
  puuid TEXT PRIMARY KEY,
  last_viewed_at INTEGER NOT NULL
);
";

/// Most LP points returned for one player (the newest ones).
const LP_POINTS_MAX: u32 = 500;

/// Columns added after the first release: `(table, column, definition)`.
/// Rows that predate them were all Diamond+ games, hence DEFAULT 6 (DIAMOND).
const ADDED_COLUMNS: [(&str, &str, &str); 2] = [
    ("matches", "tier_rank", "INTEGER NOT NULL DEFAULT 6"),
    ("builds", "tier_rank", "INTEGER NOT NULL DEFAULT 6"),
];

/// Created after the migration (they use the added columns).
/// `idx_builds_tier` extends the former `idx_builds_lookup` (same prefix).
const INDEXES: &str = "
CREATE INDEX IF NOT EXISTS idx_bans_match ON bans(match_id);
DROP INDEX IF EXISTS idx_builds_lookup;
CREATE INDEX IF NOT EXISTS idx_builds_tier ON builds(patch, champion_id, role, tier_rank);
CREATE INDEX IF NOT EXISTS idx_matches_tier ON matches(patch, tier_rank);
CREATE INDEX IF NOT EXISTS idx_players_tier ON players(tier, last_crawled_at);
";

pub struct Repo {
    conn: Mutex<Connection>,
}

fn role_str(r: Role) -> &'static str {
    match r {
        Role::Top => "top",
        Role::Jungle => "jungle",
        Role::Mid => "mid",
        Role::Adc => "adc",
        Role::Support => "support",
    }
}

fn parse_role(s: &str) -> Result<Role> {
    Ok(serde_json::from_value(serde_json::Value::String(
        s.to_string(),
    ))?)
}

fn json<T: serde::Serialize + ?Sized>(v: &T) -> Result<String> {
    Ok(serde_json::to_string(v)?)
}

fn from_json<T: DeserializeOwned>(s: &str) -> Result<T> {
    Ok(serde_json::from_str(s)?)
}

/// "26.10" -> (26, 10); unparsable parts sort lowest.
fn patch_key(p: &str) -> (u32, u32) {
    let mut it = p.split('.').map(|x| x.parse::<u32>().unwrap_or(0));
    (it.next().unwrap_or(0), it.next().unwrap_or(0))
}

fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool> {
    Ok(conn
        .query_row(
            "SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2",
            params![table, column],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}

/// Lowest and highest `tier_rank` included in `r` (bounds of `BETWEEN`).
fn rank_bounds(r: impl Into<TierRange>) -> (u8, u8) {
    let r = r.into();
    (r.min.min_tier().rank(), r.max_rank())
}

/// Before the date index existed, `match_summaries` was also filled by the
/// crawler (about 4 KB per crawled match). It is only a cache, so an old table
/// (no index yet) is dropped: a metadata operation whose pages go back to the
/// free list, without VACUUM or any long scan. The table is then recreated
/// with its index and filled again by history requests only.
fn drop_crawler_summaries(conn: &Connection) -> Result<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='match_summaries')",
        [],
        |r| r.get(0),
    )?;
    let indexed: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_summaries_created')",
        [],
        |r| r.get(0),
    )?;
    if exists && !indexed {
        conn.execute_batch("DROP TABLE match_summaries")?;
    }
    Ok(())
}

impl Repo {
    pub fn open(path: &str) -> Result<Repo> {
        Repo::from_connection(Connection::open(path)?)
    }

    /// Creates the schema, or migrates an existing database in place.
    pub fn from_connection(conn: Connection) -> Result<Repo> {
        drop_crawler_summaries(&conn)?;
        conn.execute_batch(SCHEMA)?;
        for (table, column, def) in ADDED_COLUMNS {
            if !has_column(&conn, table, column)? {
                conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {def}"))?;
            }
        }
        conn.execute_batch(INDEXES)?;
        Ok(Repo {
            conn: Mutex::new(conn),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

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

    /// Stores (or replaces) the compact form of a match-v5 body.
    pub fn put_match_summary(&self, m: &MatchSummary) -> Result<()> {
        self.lock().execute(
            "INSERT OR REPLACE INTO match_summaries(match_id, game_creation, body) VALUES(?1, ?2, ?3)",
            params![m.match_id, m.game_creation, json(m)?],
        )?;
        Ok(())
    }

    pub fn match_summary(&self, id: &str) -> Result<Option<MatchSummary>> {
        let body: Option<String> = self
            .lock()
            .query_row(
                "SELECT body FROM match_summaries WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        body.map(|b| from_json(&b)).transpose()
    }

    /// Drops at most `limit` stored summaries of games started before
    /// `before_ms` (oldest first, through the date index). Call until it
    /// returns less than `limit`; the lock is released between calls.
    pub fn prune_match_summaries(&self, before_ms: i64, limit: usize) -> Result<usize> {
        Ok(self.lock().execute(
            "DELETE FROM match_summaries WHERE match_id IN (
               SELECT match_id FROM match_summaries
               WHERE game_creation < ?1 ORDER BY game_creation LIMIT ?2)",
            params![before_ms, limit as i64],
        )?)
    }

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
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![puuid, p.at, p.tier, p.division, p.lp, p.wins, p.losses],
        )?;
        Ok(true)
    }

    /// Solo/duo LP snapshots of `puuid`, oldest first (the newest 500).
    pub fn lp_history(&self, puuid: &str) -> Result<Vec<LpPoint>> {
        let conn = self.lock();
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
            "INSERT INTO tracked_players(puuid, last_viewed_at) VALUES(?1, ?2)
             ON CONFLICT(puuid) DO UPDATE SET last_viewed_at = excluded.last_viewed_at",
            params![puuid, at_ms],
        )?;
        Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, Tier, TierRange};

    fn row(m: &str, patch: &str, champ: u32, role: Role) -> BuildRow {
        BuildRow {
            match_id: m.into(),
            patch: patch.into(),
            champion_id: champ,
            role,
            win: true,
            primary_style_id: 8100,
            sub_style_id: 8300,
            perk_ids: vec![8112, 8126, 8138, 8135, 8345, 8347],
            shard_ids: vec![5008, 5008, 5002],
            spells: [4, 14],
            start_items: vec![1055, 2003, 2003],
            core_items: vec![6655, 3020, 4645],
            core_times_min: vec![9, 15, 21],
            boots: Some(3020),
            skill_path: vec![Skill::Q, Skill::W, Skill::E, Skill::Q],
            skill_max_order: [Skill::Q, Skill::W, Skill::E],
        }
    }

    fn put(r: &Repo, m: &str, patch: &str, champ: u32, role: Role, bans: &[u32]) {
        put_in(r, m, patch, Tier::Diamond, champ, role, bans);
    }

    fn put_in(r: &Repo, m: &str, patch: &str, tier: Tier, champ: u32, role: Role, bans: &[u32]) {
        r.insert_match(m, patch, tier, 1000, &[row(m, patch, champ, role)], bans)
            .unwrap();
    }

    const D: Bracket = Bracket::Diamond;
    const ALL: Bracket = Bracket::All;

    #[test]
    fn build_row_round_trips() {
        let r = Repo::open(":memory:").unwrap();
        let b = row("EUW1_1", "26.9", 103, Role::Mid);
        r.insert_match(
            "EUW1_1",
            "26.9",
            Tier::Diamond,
            5,
            std::slice::from_ref(&b),
            &[],
        )
        .unwrap();
        assert_eq!(
            r.builds_for("26.9", 103, Some(Role::Mid), D).unwrap(),
            vec![b.clone()]
        );
        assert_eq!(r.builds_for("26.9", 103, None, D).unwrap(), vec![b]);
        assert!(r
            .builds_for("26.9", 103, Some(Role::Top), D)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn has_match_after_seen_and_insert() {
        let r = Repo::open(":memory:").unwrap();
        assert!(!r.has_match("a").unwrap());
        r.mark_match_seen("a").unwrap();
        assert!(r.has_match("a").unwrap());
        put(&r, "b", "26.9", 1, Role::Top, &[]);
        assert!(r.has_match("b").unwrap());
        // seen-then-insert fills in the patch
        put(&r, "a", "26.9", 2, Role::Top, &[]);
        assert_eq!(r.match_count("26.9", D).unwrap(), 2);
    }

    #[test]
    fn patches_sorted_numerically() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "a", "26.9", 1, Role::Top, &[]);
        put(&r, "b", "26.10", 1, Role::Top, &[]);
        assert_eq!(r.patches().unwrap(), vec!["26.10", "26.9"]);
    }

    #[test]
    fn delete_patches_except_removes_old_data() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "a", "26.9", 1, Role::Top, &[7]);
        put(&r, "b", "26.10", 1, Role::Top, &[7]);
        r.mark_match_seen("seen").unwrap();
        r.delete_patches_except(&["26.10".to_string()]).unwrap();
        assert_eq!(r.patches().unwrap(), vec!["26.10"]);
        assert!(r.builds_for("26.9", 1, None, D).unwrap().is_empty());
        assert_eq!(r.ban_count("26.9", 7, D).unwrap(), 0);
        assert!(!r.has_match("a").unwrap());
        assert_eq!(r.ban_count("26.10", 7, D).unwrap(), 1);
        assert_eq!(r.builds_for("26.10", 1, None, D).unwrap().len(), 1);
        assert!(r.has_match("seen").unwrap());
        let n: u64 = r
            .lock()
            .query_row("SELECT COUNT(*) FROM bans", [], |x| x.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn next_player_prefers_never_crawled() {
        let r = Repo::open(":memory:").unwrap();
        assert_eq!(r.next_player().unwrap(), None);
        r.upsert_players(&[
            ("p1".into(), "DIAMOND".into()),
            ("p2".into(), "MASTER".into()),
        ])
        .unwrap();
        r.mark_player_crawled("p1", 100).unwrap();
        assert_eq!(r.next_player().unwrap().as_deref(), Some("p2"));
        r.mark_player_crawled("p2", 50).unwrap();
        assert_eq!(r.next_player().unwrap().as_deref(), Some("p2"));
        // upsert must not reset crawl time
        r.upsert_players(&[("p2".into(), "DIAMOND".into())])
            .unwrap();
        assert_eq!(r.next_player().unwrap().as_deref(), Some("p2"));
    }

    #[test]
    fn most_played_role_and_counts() {
        let r = Repo::open(":memory:").unwrap();
        assert_eq!(r.most_played_role("26.9", 1, D).unwrap(), None);
        put(&r, "a", "26.9", 1, Role::Mid, &[5, 5]);
        put(&r, "b", "26.9", 1, Role::Top, &[]);
        put(&r, "c", "26.9", 1, Role::Mid, &[]);
        assert_eq!(r.most_played_role("26.9", 1, D).unwrap(), Some(Role::Mid));
        assert_eq!(r.ban_count("26.9", 5, D).unwrap(), 2);
        assert_eq!(r.match_count("26.9", D).unwrap(), 3);
        assert_eq!(r.last_match_at().unwrap(), Some(1000));
    }

    #[test]
    fn bracket_filters_by_minimum_tier() {
        let r = Repo::open(":memory:").unwrap();
        put_in(&r, "iron", "26.9", Tier::Iron, 1, Role::Mid, &[9]);
        put_in(&r, "silver", "26.9", Tier::Silver, 1, Role::Mid, &[9]);
        put_in(&r, "gold", "26.9", Tier::Gold, 1, Role::Mid, &[9]);
        put_in(&r, "plat", "26.9", Tier::Platinum, 1, Role::Top, &[]);
        put_in(&r, "chall", "26.9", Tier::Challenger, 1, Role::Top, &[9]);
        let ids = |b: Bracket| -> Vec<String> {
            r.builds_for("26.9", 1, None, b)
                .unwrap()
                .into_iter()
                .map(|x| x.match_id)
                .collect()
        };
        // GOLD = or et au-dessus : platine oui, argent non.
        assert_eq!(ids(Bracket::Gold), ["chall", "gold", "plat"]);
        assert_eq!(ids(ALL), ["chall", "gold", "iron", "plat", "silver"]);
        assert_eq!(ids(Bracket::Master), ["chall"]);
        assert!(ids(Bracket::Diamond) == ["chall"]);
        assert_eq!(r.match_count("26.9", ALL).unwrap(), 5);
        assert_eq!(r.match_count("26.9", Bracket::Gold).unwrap(), 3);
        assert_eq!(r.match_count("26.9", Bracket::Emerald).unwrap(), 1);
        assert_eq!(r.ban_count("26.9", 9, ALL).unwrap(), 4);
        assert_eq!(r.ban_count("26.9", 9, Bracket::Gold).unwrap(), 2);
        // Rôle le plus joué dans la tranche : mid au total, top en or+.
        assert_eq!(r.most_played_role("26.9", 1, ALL).unwrap(), Some(Role::Mid));
        assert_eq!(
            r.most_played_role("26.9", 1, Bracket::Gold).unwrap(),
            Some(Role::Top)
        );
        // Bounded range (Auto): or–platine, sans le challenger.
        let gold_plat = TierRange {
            min: Bracket::Gold,
            max: Some(Tier::Platinum),
        };
        let ids_in = |b: TierRange| -> Vec<String> {
            r.builds_for("26.9", 1, None, b)
                .unwrap()
                .into_iter()
                .map(|x| x.match_id)
                .collect()
        };
        assert_eq!(ids_in(gold_plat), ["gold", "plat"]);
        assert_eq!(r.match_count("26.9", gold_plat).unwrap(), 2);
        assert_eq!(r.ban_count("26.9", 9, gold_plat).unwrap(), 1);
        assert_eq!(
            r.builds_for("26.9", 1, Some(Role::Mid), gold_plat)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            r.most_played_role("26.9", 1, gold_plat).unwrap(),
            Some(Role::Mid),
            "tie broken by name"
        );
        let by_tier = r.match_counts_by_tier("26.9").unwrap();
        assert_eq!(by_tier[usize::from(Tier::Iron.rank())], 1);
        assert_eq!(by_tier[usize::from(Tier::Challenger.rank())], 1);
        assert_eq!(by_tier.iter().sum::<u64>(), 5);
    }

    /// Schema of a database written before the rank brackets.
    const OLD_SCHEMA: &str = "
        CREATE TABLE players(puuid TEXT PRIMARY KEY, tier TEXT NOT NULL,
          last_crawled_at INTEGER NULL);
        CREATE TABLE matches(match_id TEXT PRIMARY KEY, patch TEXT NULL,
          game_creation INTEGER NULL);
        CREATE TABLE bans(match_id TEXT NOT NULL, champion_id INTEGER NOT NULL);
        CREATE INDEX idx_bans_match ON bans(match_id);
        CREATE TABLE builds(match_id TEXT NOT NULL, patch TEXT NOT NULL,
          champion_id INTEGER NOT NULL, role TEXT NOT NULL, win INTEGER NOT NULL,
          primary_style_id INTEGER NOT NULL, sub_style_id INTEGER NOT NULL,
          perk_ids TEXT NOT NULL, shard_ids TEXT NOT NULL, spells TEXT NOT NULL,
          start_items TEXT NOT NULL, core_items TEXT NOT NULL,
          core_times_min TEXT NOT NULL, boots INTEGER NULL, skill_path TEXT NOT NULL,
          skill_max_order TEXT NOT NULL, PRIMARY KEY(match_id, champion_id));
        CREATE INDEX idx_builds_lookup ON builds(patch, champion_id, role);
        INSERT INTO players VALUES('p1', 'MASTER', NULL);
        INSERT INTO matches VALUES('old', '26.9', 1000);
        INSERT INTO matches VALUES('seen', NULL, NULL);
        INSERT INTO bans VALUES('old', 7);
        INSERT INTO builds VALUES('old', '26.9', 1, 'mid', 1, 8100, 8300,
          '[8112]', '[5008]', '[4,14]', '[1055]', '[6655]', '[9]', 3020, '[\"Q\"]',
          '[\"Q\",\"W\",\"E\"]');
    ";

    fn columns(r: &Repo, table: &str) -> Vec<String> {
        let conn = r.lock();
        let mut st = conn
            .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .unwrap();
        let v = st
            .query_map([], |x| x.get(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<String>>>()
            .unwrap();
        v
    }

    #[test]
    fn migrates_an_existing_database_in_place_as_diamond() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(OLD_SCHEMA).unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert!(columns(&r, "matches").contains(&"tier_rank".to_string()));
        assert!(columns(&r, "builds").contains(&"tier_rank".to_string()));
        // Old rows were all Diamond+: they count as DIAMOND.
        assert_eq!(r.builds_for("26.9", 1, None, D).unwrap().len(), 1);
        assert!(r
            .builds_for("26.9", 1, None, Bracket::Master)
            .unwrap()
            .is_empty());
        assert_eq!(r.match_count("26.9", D).unwrap(), 1);
        assert_eq!(r.ban_count("26.9", 7, D).unwrap(), 1);
        assert_eq!(r.match_count("26.9", Bracket::Master).unwrap(), 0);
        assert!(r.has_match("seen").unwrap());
        assert_eq!(r.next_player().unwrap().as_deref(), Some("p1"));
        // Index for the bracket lookup.
        let indexes: Vec<String> = {
            let conn = r.lock();
            let mut st = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
                .unwrap();
            let v = st
                .query_map([], |x| x.get(0))
                .unwrap()
                .collect::<rusqlite::Result<Vec<String>>>()
                .unwrap();
            v
        };
        assert!(
            indexes.contains(&"idx_builds_tier".to_string()),
            "{indexes:?}"
        );
        assert!(
            indexes.contains(&"idx_matches_tier".to_string()),
            "{indexes:?}"
        );
        assert!(
            indexes.contains(&"idx_players_tier".to_string()),
            "{indexes:?}"
        );
        // Opening again is a no-op.
        let conn = r.conn.into_inner().unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert_eq!(r.match_count("26.9", D).unwrap(), 1);
        put_in(&r, "new", "26.9", Tier::Gold, 1, Role::Mid, &[]);
        assert_eq!(r.match_count("26.9", ALL).unwrap(), 2);
        assert_eq!(r.match_count("26.9", D).unwrap(), 1);
    }

    #[test]
    fn next_player_in_tier_prefers_never_then_least_recently_crawled() {
        let r = Repo::open(":memory:").unwrap();
        r.upsert_players(&[
            ("g1".into(), "GOLD".into()),
            ("g2".into(), "GOLD".into()),
            ("m1".into(), "MASTER".into()),
        ])
        .unwrap();
        assert_eq!(r.next_player_in(Tier::Iron).unwrap(), None);
        assert_eq!(
            r.next_player_in(Tier::Master).unwrap().as_deref(),
            Some("m1")
        );
        r.mark_player_crawled("g1", 100).unwrap();
        assert_eq!(r.next_player_in(Tier::Gold).unwrap().as_deref(), Some("g2"));
        r.mark_player_crawled("g2", 50).unwrap();
        assert_eq!(r.next_player_in(Tier::Gold).unwrap().as_deref(), Some("g2"));
    }

    fn lp(at: i64, lp: u32, wins: u32) -> LpPoint {
        LpPoint {
            at,
            tier: "GOLD".into(),
            division: "II".into(),
            lp,
            wins,
            losses: 10,
        }
    }

    #[test]
    fn lp_snapshot_dedupe_within_ten_minutes() {
        let r = Repo::open(":memory:").unwrap();
        let ten_min = 10 * 60_000;
        assert!(r.record_lp("p", &lp(0, 40, 20), ten_min).unwrap());
        // Same values 5 min later: skipped.
        assert!(!r.record_lp("p", &lp(300_000, 40, 20), ten_min).unwrap());
        // Changed values: kept at once.
        assert!(r.record_lp("p", &lp(360_000, 58, 21), ten_min).unwrap());
        // Same values, but more than 10 min after the latest: kept.
        assert!(r
            .record_lp("p", &lp(360_000 + ten_min, 58, 21), ten_min)
            .unwrap());
        // Another player is independent.
        assert!(r.record_lp("q", &lp(1, 40, 20), ten_min).unwrap());
        let h = r.lp_history("p").unwrap();
        assert_eq!(
            h.iter().map(|p| (p.at, p.lp)).collect::<Vec<_>>(),
            [(0, 40), (360_000, 58), (960_000, 58)]
        );
        assert!(r.lp_history("nobody").unwrap().is_empty());
    }

    #[test]
    fn prune_works_in_small_batches_through_the_date_index() {
        let r = Repo::open(":memory:").unwrap();
        for i in 0..25 {
            r.put_match_summary(&MatchSummary {
                match_id: format!("EUW1_{i}"),
                queue_id: 420,
                game_creation: i,
                duration_s: 1,
                remake: false,
                participants: vec![],
            })
            .unwrap();
        }
        assert_eq!(r.prune_match_summaries(20, 8).unwrap(), 8);
        assert_eq!(r.prune_match_summaries(20, 8).unwrap(), 8);
        assert_eq!(r.prune_match_summaries(20, 8).unwrap(), 4);
        assert_eq!(r.prune_match_summaries(20, 8).unwrap(), 0);
        assert!(r.match_summary("EUW1_20").unwrap().is_some());
        let conn = r.lock();
        let plan: String = conn
            .query_row(
                "EXPLAIN QUERY PLAN SELECT match_id FROM match_summaries WHERE game_creation < 5 ORDER BY game_creation LIMIT 8",
                [],
                |row| row.get(3),
            )
            .unwrap();
        assert!(plan.contains("idx_summaries_created"), "{plan}");
    }

    #[test]
    fn migration_drops_summaries_stored_by_the_old_crawler() {
        let conn = Connection::open_in_memory().unwrap();
        // Phase-2 first version: table without the date index, rows from the crawler.
        conn.execute_batch(
            "CREATE TABLE match_summaries(match_id TEXT PRIMARY KEY, game_creation INTEGER NOT NULL, body TEXT NOT NULL);
             INSERT INTO match_summaries VALUES('EUW1_1', 1, '{}');",
        )
        .unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert_eq!(r.match_summary("EUW1_1").unwrap(), None);
        // The table is usable again, and a second open keeps new rows.
        r.put_match_summary(&MatchSummary {
            match_id: "EUW1_2".into(),
            queue_id: 420,
            game_creation: 2,
            duration_s: 1,
            remake: false,
            participants: vec![],
        })
        .unwrap();
        let conn = r.conn.into_inner().unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert!(r.match_summary("EUW1_2").unwrap().is_some());
    }

    #[test]
    fn match_summary_round_trips_and_prunes_by_age() {
        let r = Repo::open(":memory:").unwrap();
        let m = MatchSummary {
            match_id: "EUW1_1".into(),
            queue_id: 420,
            game_creation: 1_000,
            duration_s: 1800,
            remake: false,
            participants: vec![],
        };
        assert_eq!(r.match_summary("EUW1_1").unwrap(), None);
        r.put_match_summary(&m).unwrap();
        assert_eq!(r.match_summary("EUW1_1").unwrap(), Some(m.clone()));
        r.put_match_summary(&MatchSummary {
            match_id: "EUW1_2".into(),
            game_creation: 5_000,
            ..m
        })
        .unwrap();
        assert_eq!(r.prune_match_summaries(2_000, 10).unwrap(), 1);
        assert_eq!(r.match_summary("EUW1_1").unwrap(), None);
        assert!(r.match_summary("EUW1_2").unwrap().is_some());
    }

    #[test]
    fn tracked_players_by_last_view() {
        let r = Repo::open(":memory:").unwrap();
        r.touch_tracked("a", 100).unwrap();
        r.touch_tracked("b", 50).unwrap();
        r.touch_tracked("b", 200).unwrap();
        assert_eq!(r.tracked_since(150).unwrap(), ["b"]);
        assert_eq!(r.tracked_since(0).unwrap(), ["a", "b"]);
    }
}
