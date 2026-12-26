//! SQLite repository: opening, versioned migrations, then one file per domain
//! (`crawl`: players/matches/bans/builds, `summaries`, `lp`).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, TryLockError};

use hpl_shared::{Role, TierRange};
use rusqlite::Connection;
use serde::de::DeserializeOwned;

mod averages_rows;
mod champion_figures;
mod crawl;
mod crawl_stats;
mod damage;
mod devices;
mod forget;
mod inactive;
mod ladder;
mod lp;
mod matchups_rows;
mod migrations;
mod modes;
mod otp;
mod pairs_rows;
mod patch_stats;
#[cfg(test)]
mod pool_tests;
mod pros;
mod season;
mod souls;
mod studio;
pub(crate) mod summaries;
mod tierlist_rows;
mod timelines;
#[cfg(test)]
mod totals_tests;
#[cfg(test)]
mod work_tests;

pub use averages_rows::AverageSums;
pub use devices::{Device, MAX_PENDING};
pub use forget::ForgetReport;
pub use ladder::{LadderGames, LadderName, LadderRow};
pub use matchups_rows::{CounterCount, DuelCount};
pub use modes::{ModeChoiceRow, ModePickRow};
pub use otp::ApexCount;
pub use pairs_rows::{DayCount, PairCount};
pub use pros::{ProAccount, ProGameRow, ProState};
pub use season::{FollowRules, JobTimes, SeasonJob, SeasonProgress, SeasonSlot};
pub use souls::SoulRow;
pub use studio::StudioSum;
pub use tierlist_rows::{PatchFigures, RoleCount};

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error(
        "base de donnees trop recente : version {found} trouvee, version maximale connue {max}"
    )]
    SchemaTooNew { found: i64, max: i64 },
}

pub type Result<T> = std::result::Result<T, DbError>;

/// Connections that only read, beside the one that writes.
const READERS: usize = 4;
/// Size the write-ahead log is cut back to after a checkpoint.
const WAL_KEPT_BYTES: i64 = 64 * 1024 * 1024;
/// How much of the file a reader maps (measured in `pool_tests.rs`).
const MMAP_BYTES: i64 = 1536 * 1024 * 1024;

pub struct Repo {
    conn: Mutex<Connection>,
    /// Empty for a base held in memory: reads then go through `conn`.
    readers: Vec<Mutex<Connection>>,
    next_reader: AtomicUsize,
    /// Cached [`Repo::patches`]; see `crawl.rs` for when it is dropped.
    patches_cache: Mutex<Option<Vec<String>>>,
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

/// Lowest and highest `tier_rank` included in `r` (bounds of `BETWEEN`).
fn rank_bounds(r: impl Into<TierRange>) -> (u8, u8) {
    let r = r.into();
    (r.min.min_tier().rank(), r.max_rank())
}

/// `auto_vacuum` can only change through a `VACUUM`, which cannot run in a
/// migration transaction: done once here (instant on a new database), so that
/// purged pages can later be given back with `incremental_vacuum`.
fn ensure_incremental_vacuum(conn: &Connection) -> Result<()> {
    const INCREMENTAL: i64 = 2;
    let mode: i64 = conn.query_row("PRAGMA auto_vacuum", [], |r| r.get(0))?;
    if mode != INCREMENTAL {
        conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;")?;
    }
    Ok(())
}

/// The databases hold puuids and names: the server's user only. SQLite gives
/// the files it creates beside one (`-wal`, `-shm`) the same rights.
fn keep_private(path: &str) {
    #[cfg(unix)]
    for suffix in ["", "-wal", "-shm"] {
        use std::os::unix::fs::PermissionsExt;
        let file = format!("{path}{suffix}");
        let private = std::fs::Permissions::from_mode(0o600);
        match std::fs::set_permissions(&file, private) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => tracing::warn!("droits de {file} non restreints : {e}"),
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

impl Repo {
    /// Gives at most `pages` free pages back to the file (no-op on a database
    /// that is not in incremental mode).
    pub fn incremental_vacuum(&self, pages: u32) -> Result<()> {
        // One page per step: every row must be read.
        let conn = self.lock();
        let mut st = conn.prepare(&format!("PRAGMA incremental_vacuum({pages})"))?;
        let mut rows = st.query([])?;
        while rows.next()?.is_some() {}
        Ok(())
    }

    pub fn open(path: &str) -> Result<Repo> {
        let conn = Connection::open(path)?;
        let on_disk = !path.is_empty() && path != ":memory:";
        if on_disk {
            keep_private(path);
        }
        let mut repo = Repo::from_connection(conn)?;
        if on_disk {
            repo.open_readers(path)?;
        }
        Ok(repo)
    }

    /// Write-ahead logging, so that readers and the writer do not stop each
    /// other, then the readers. Set after the migrations: an index rebuild
    /// would otherwise be written twice.
    fn open_readers(&mut self, path: &str) -> Result<()> {
        let conn = self.lock();
        conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
        conn.query_row(
            &format!("PRAGMA journal_size_limit = {WAL_KEPT_BYTES}"),
            [],
            |_| Ok(()),
        )?;
        drop(conn);
        for _ in 0..READERS {
            let reader = Connection::open(path)?;
            reader.execute_batch("PRAGMA query_only = ON")?;
            reader.query_row(&format!("PRAGMA mmap_size = {MMAP_BYTES}"), [], |_| Ok(()))?;
            self.readers.push(Mutex::new(reader));
        }
        Ok(())
    }

    /// Creates the schema, or migrates an existing database in place.
    pub fn from_connection(mut conn: Connection) -> Result<Repo> {
        migrations::run(&mut conn)?;
        ensure_incremental_vacuum(&conn)?;
        Ok(Repo {
            conn: Mutex::new(conn),
            readers: Vec::new(),
            next_reader: AtomicUsize::new(0),
            patches_cache: Mutex::new(None),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A free reader, or the next one in turn. For statements that only read:
    /// whatever must agree with a write of its own stays on [`Repo::lock`].
    fn read(&self) -> MutexGuard<'_, Connection> {
        if self.readers.is_empty() {
            return self.lock();
        }
        for reader in &self.readers {
            match reader.try_lock() {
                Ok(free) => return free,
                Err(TryLockError::Poisoned(p)) => return p.into_inner(),
                Err(TryLockError::WouldBlock) => {}
            }
        }
        let turn = self.next_reader.fetch_add(1, Ordering::Relaxed) % self.readers.len();
        self.readers[turn].lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::BuildRow;
    use hpl_shared::{Bracket, LpPoint, MatchSummary, Skill, Tier, TierRange};

    /// The databases hold puuids and names: nobody else on the host reads them.
    #[cfg(unix)]
    #[test]
    fn a_database_and_its_log_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hpl-kr.db");
        // As left by an earlier delivery: readable by all.
        drop(rusqlite::Connection::open(&path).unwrap());
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let repo = Repo::open(path.to_str().unwrap()).unwrap();
        // The log appears with the first write.
        repo.mark_match_seen("EUW1_1").unwrap();
        for name in ["hpl-kr.db", "hpl-kr.db-wal", "hpl-kr.db-shm"] {
            let mode = std::fs::metadata(dir.path().join(name))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600, "{name}");
        }
        drop(repo);
    }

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
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: Default::default(),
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
    fn a_champion_banned_by_both_teams_counts_once_per_game() {
        let r = Repo::open(":memory:").unwrap();
        put(&r, "EUW1_1", "26.9", 103, Role::Mid, &[7, 7, 8]);
        put(&r, "EUW1_2", "26.9", 103, Role::Mid, &[7]);
        assert_eq!(r.ban_count("26.9", 7, D).unwrap(), 2);
        assert_eq!(r.ban_count("26.9", 8, D).unwrap(), 1);
        let stored: i64 = r
            .lock()
            .query_row("SELECT SUM(bans) FROM live_bans", [], |x| x.get(0))
            .unwrap();
        assert_eq!(stored, 3);
    }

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
    fn database_is_in_incremental_vacuum_mode() {
        let r = Repo::open(":memory:").unwrap();
        let mode: i64 = r
            .lock()
            .query_row("PRAGMA auto_vacuum", [], |row| row.get(0))
            .unwrap();
        assert_eq!(mode, 2);
        r.incremental_vacuum(100).unwrap();
    }

    #[test]
    fn delete_patches_except_works_over_several_batches() {
        let r = Repo::open(":memory:").unwrap();
        for i in 0..1100 {
            put(&r, &format!("old{i}"), "26.9", 1, Role::Mid, &[5]);
        }
        put(&r, "new", "26.10", 1, Role::Mid, &[5]);
        r.delete_patches_except(&["26.10".to_string()]).unwrap();
        assert_eq!(r.patches().unwrap(), ["26.10"]);
        let n = |t: &str| -> i64 {
            r.lock()
                .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |x| x.get(0))
                .unwrap()
        };
        assert_eq!((n("matches"), n("builds"), n("bans")), (1, 1, 1));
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
        put(&r, "a", "26.9", 1, Role::Mid, &[5]);
        put(&r, "b", "26.9", 1, Role::Top, &[]);
        put(&r, "c", "26.9", 1, Role::Mid, &[5]);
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
                teams: vec![],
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
            teams: vec![],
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
            teams: vec![],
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

    /// Schema exactly as shipped in release 0.3.0 (no `user_version`, no
    /// `tier_rank` columns, crawler-filled summaries without date index).
    const V0_3_0_SCHEMA: &str = "
        CREATE TABLE players(puuid TEXT PRIMARY KEY, tier TEXT NOT NULL, last_crawled_at INTEGER NULL);
        CREATE TABLE matches(match_id TEXT PRIMARY KEY, patch TEXT NULL, game_creation INTEGER NULL);
        CREATE TABLE bans(match_id TEXT NOT NULL, champion_id INTEGER NOT NULL);
        CREATE TABLE builds(
          match_id TEXT NOT NULL, patch TEXT NOT NULL, champion_id INTEGER NOT NULL,
          role TEXT NOT NULL, win INTEGER NOT NULL, primary_style_id INTEGER NOT NULL,
          sub_style_id INTEGER NOT NULL, perk_ids TEXT NOT NULL, shard_ids TEXT NOT NULL,
          spells TEXT NOT NULL, start_items TEXT NOT NULL, core_items TEXT NOT NULL,
          core_times_min TEXT NOT NULL, boots INTEGER NULL, skill_path TEXT NOT NULL,
          skill_max_order TEXT NOT NULL, PRIMARY KEY(match_id, champion_id));
        CREATE INDEX idx_builds_lookup ON builds(patch, champion_id, role);
        CREATE TABLE match_summaries(match_id TEXT PRIMARY KEY, game_creation INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE lp_snapshots(puuid TEXT NOT NULL, at INTEGER NOT NULL, tier TEXT NOT NULL,
          division TEXT NOT NULL, lp INTEGER NOT NULL, wins INTEGER NOT NULL, losses INTEGER NOT NULL);
        CREATE INDEX idx_lp_puuid ON lp_snapshots(puuid, at);
        CREATE TABLE tracked_players(puuid TEXT PRIMARY KEY, last_viewed_at INTEGER NOT NULL);
        INSERT INTO players VALUES('p1', 'DIAMOND', NULL);
        INSERT INTO matches VALUES('old', '26.9', 1000);
        INSERT INTO bans VALUES('old', 7);
        INSERT INTO builds VALUES('old', '26.9', 1, 'mid', 1, 8100, 8300,
          '[8112]', '[5008]', '[4,14]', '[1055]', '[6655]', '[9]', 3020, '[\"Q\"]',
          '[\"Q\",\"W\",\"E\"]');
        INSERT INTO lp_snapshots VALUES('p1', 5, 'DIAMOND', 'IV', 10, 3, 2);
        INSERT INTO tracked_players VALUES('p1', 9);
    ";

    fn user_version(r: &Repo) -> i64 {
        r.lock()
            .query_row("PRAGMA user_version", [], |x| x.get(0))
            .unwrap()
    }

    #[test]
    fn v0_3_0_database_is_migrated_to_the_latest_version() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(V0_3_0_SCHEMA).unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert_eq!(user_version(&r), migrations::LATEST);
        assert!(columns(&r, "matches").contains(&"tier_rank".to_string()));
        assert!(columns(&r, "builds").contains(&"tier_rank".to_string()));
        // Data survives, old games count as DIAMOND.
        assert_eq!(r.builds_for("26.9", 1, None, D).unwrap().len(), 1);
        assert_eq!(r.match_count("26.9", D).unwrap(), 1);
        assert_eq!(r.ban_count("26.9", 7, D).unwrap(), 1);
        assert_eq!(r.next_player().unwrap().as_deref(), Some("p1"));
        assert_eq!(r.lp_history("p1").unwrap().len(), 1);
        assert_eq!(r.tracked_since(0).unwrap(), vec!["p1".to_string()]);
        // Indexes of the latest version exist, the replaced one is gone.
        let conn = r.lock();
        let has = |name: &str| -> bool {
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                [name],
                |x| x.get(0),
            )
            .unwrap()
        };
        assert!(has("idx_builds_tier") && has("idx_matches_tier") && has("idx_bans_match"));
        assert!(has("idx_summaries_created") && has("idx_players_tier"));
        assert!(!has("idx_builds_lookup"));
    }

    #[test]
    fn second_open_replays_no_migration() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(V0_3_0_SCHEMA).unwrap();
        let r = Repo::from_connection(conn).unwrap();
        // Rows written after migration; a replayed v1 would drop an unindexed
        // summaries table, a replayed v2 would recreate indexes: use a marker
        // that only a replay could remove or change.
        put_in(&r, "new", "26.9", Tier::Gold, 1, Role::Mid, &[]);
        r.lock()
            .execute_batch("DROP INDEX idx_players_tier")
            .unwrap();
        let conn = r.conn.into_inner().unwrap();
        let r = Repo::from_connection(conn).unwrap();
        assert_eq!(user_version(&r), migrations::LATEST);
        let recreated: bool = r
            .lock()
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'idx_players_tier')",
                [],
                |x| x.get(0),
            )
            .unwrap();
        assert!(!recreated, "migration v2 was replayed");
        assert_eq!(r.match_count("26.9", ALL).unwrap(), 2);
    }

    #[test]
    fn fresh_database_gets_the_latest_version() {
        let r = Repo::open(":memory:").unwrap();
        assert_eq!(user_version(&r), migrations::LATEST);
    }

    #[test]
    fn database_newer_than_known_is_refused_untouched() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE marker(x); PRAGMA user_version = 99;")
            .unwrap();
        let err = Repo::from_connection(conn).err().expect("must refuse");
        assert!(matches!(err, DbError::SchemaTooNew { found: 99, .. }));
        assert!(err.to_string().contains("99"));
    }

    #[test]
    fn incremental_vacuum_gives_back_the_pages_asked_for() {
        let r = Repo::open(":memory:").unwrap();
        r.lock()
            .execute_batch(
                "CREATE TABLE bulk(x BLOB);
                 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
                 INSERT INTO bulk SELECT zeroblob(4000) FROM n;
                 DROP TABLE bulk;",
            )
            .unwrap();
        let free = || -> i64 {
            r.lock()
                .query_row("PRAGMA freelist_count", [], |x| x.get(0))
                .unwrap()
        };
        let before = free();
        assert!(before > 100, "{before}");
        r.incremental_vacuum(50).unwrap();
        assert_eq!(free(), before - 50);
        r.incremental_vacuum(10_000).unwrap();
        assert_eq!(free(), 0);
    }
}
