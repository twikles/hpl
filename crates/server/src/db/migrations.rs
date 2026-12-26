//! Versioned schema migrations. `PRAGMA user_version` holds the number of the
//! last applied migration; each migration is one function in [`MIGRATIONS`]
//! (index + 1 = version) and runs in its own transaction. Never edit a
//! released migration: add a new function at the end of the list.
//!
//! A database newer than the binary is refused, unless it says an older binary
//! can still use it (so a rollback after an update keeps the server running).
//! A migration that only ADDS things (new tables, indexes; nothing this list
//! already created changes, an index rebuilt wider aside) may record it, in its own transaction, as the one
//! row of `schema_compat(version, min_version)`: `version` is its own number,
//! `min_version` the oldest latest version a binary may know. A later
//! migration that does not rewrite that row is refused by every older binary.

use rusqlite::{params, Connection, OptionalExtension};

use super::{DbError, Result};

type Migration = fn(&Connection) -> Result<()>;

/// Applied in order; `MIGRATIONS[n - 1]` brings the database to version `n`.
const MIGRATIONS: &[Migration] = &[
    v1_base_schema,
    v2_indexes,
    v3_seen_at_and_lookup_indexes,
    v4_build_columns,
    v5_patch_stats,
    v6_ladder,
    v7_forgotten_puuids,
    v8_season,
    v9_covering_indexes,
    v10_live_totals,
    v11_crawler_state,
    v12_match_timelines,
    v13_match_souls,
    v14_studio,
    v15_apex_games,
    v16_modes,
    v17_pros,
    v18_studio_sides,
    v19_devices,
    v20_one_ban_per_game,
    v21_no_remakes,
    v22_early_deaths,
    v23_skill_order_and_player_listing,
    v24_damage_by_type,
];

/// Latest schema version.
#[cfg(test)]
pub(super) const LATEST: i64 = MIGRATIONS.len() as i64;

/// Applies every migration newer than the database's `user_version`.
pub(super) fn run(conn: &mut Connection) -> Result<()> {
    run_with(conn, MIGRATIONS)
}

/// [`run`] as a binary knowing only `migrations` would do it.
fn run_with(conn: &mut Connection, migrations: &[Migration]) -> Result<()> {
    let latest = migrations.len() as i64;
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    // Downgrade to an older binary: refuse, touching nothing, unless the
    // newer schema declares this binary able to use it.
    if current > latest {
        if declared_compatible(conn, current, latest)? {
            return Ok(());
        }
        return Err(DbError::SchemaTooNew {
            found: current,
            max: latest,
        });
    }
    for (i, migration) in migrations.iter().enumerate() {
        let version = i as i64 + 1;
        if version <= current {
            continue;
        }
        let tx = conn.transaction()?;
        migration(&tx)?;
        // PRAGMA takes no bound parameters; `version` is an integer we built.
        tx.execute_batch(&format!("PRAGMA user_version = {version}"))?;
        tx.commit()?;
    }
    Ok(())
}

/// True when `schema_compat` speaks of this very version and admits a binary
/// whose latest migration is `latest`.
fn declared_compatible(conn: &Connection, found: i64, latest: i64) -> Result<bool> {
    let declares: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_compat')",
        [],
        |r| r.get(0),
    )?;
    if !declares {
        return Ok(false);
    }
    Ok(conn
        .query_row(
            "SELECT 1 FROM schema_compat WHERE version = ?1 AND min_version <= ?2",
            params![found, latest],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}

/// Version 1: base tables. Idempotent on purpose: databases created before
/// versioning existed (`user_version` 0, up to release 0.3.0) already hold some
/// or all of these tables and are brought up to date here.
fn v1_base_schema(conn: &Connection) -> Result<()> {
    drop_crawler_summaries(conn)?;
    conn.execute_batch(SCHEMA)?;
    // Columns added after the first release. Rows that predate them were all
    // Diamond+ games, hence DEFAULT 6 (DIAMOND).
    for (table, column, def) in [
        ("matches", "tier_rank", "INTEGER NOT NULL DEFAULT 6"),
        ("builds", "tier_rank", "INTEGER NOT NULL DEFAULT 6"),
    ] {
        if !has_column(conn, table, column)? {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {def}"))?;
        }
    }
    Ok(())
}

/// Version 2: indexes (some use the columns added by version 1).
/// `idx_builds_tier` extends the former `idx_builds_lookup` (same prefix).
fn v2_indexes(conn: &Connection) -> Result<()> {
    conn.execute_batch(INDEXES)?;
    Ok(())
}

/// Version 3: `matches.seen_at` (when a match was only seen, so unfilled
/// entries can be purged after the lookback window) and the index for the ban
/// count (`bans.champion_id`). Self-joins on `builds(match_id, role)` are already
/// served by the `match_id` prefix of the primary key.
/// Entries already seen-only are stamped with the migration time, so they
/// expire one lookback window after the upgrade.
fn v3_seen_at_and_lookup_indexes(conn: &Connection) -> Result<()> {
    if !has_column(conn, "matches", "seen_at")? {
        conn.execute_batch("ALTER TABLE matches ADD COLUMN seen_at INTEGER NULL")?;
    }
    conn.execute_batch(
        "UPDATE matches SET seen_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
           WHERE patch IS NULL AND seen_at IS NULL;
         CREATE INDEX IF NOT EXISTS idx_bans_champion ON bans(champion_id);
         CREATE INDEX IF NOT EXISTS idx_matches_seen ON matches(seen_at);",
    )?;
    Ok(())
}

/// Columns added to `builds` by version 4 (name, SQL type).
const BUILD_COLUMNS_V4: [(&str, &str); 12] = [
    ("team_id", "INTEGER"),
    ("duration_s", "INTEGER"),
    ("queue_id", "INTEGER"),
    ("platform", "TEXT"),
    ("kills", "INTEGER"),
    ("deaths", "INTEGER"),
    ("assists", "INTEGER"),
    ("cs", "INTEGER"),
    ("gold", "INTEGER"),
    ("damage", "INTEGER"),
    ("vision_score", "INTEGER"),
    ("damage_taken", "INTEGER"),
];

/// Version 4: match context and end-of-game figures on `builds` (all
/// nullable, so no table rewrite). Older rows keep NULL, except `team_id`:
/// the crawler never stored it, so it is deduced from `win` (winners 100,
/// losers 200). Rows of one match are split into the right two teams; which
/// side is blue is not known for them.
///
/// WARNING: for these legacy rows `team_id` is ARBITRARY (100/200 only
/// labels the two teams). Use it as a real side (blue/red) only where
/// `platform IS NOT NULL`, which marks rows written by the new extractor.
fn v4_build_columns(conn: &Connection) -> Result<()> {
    for (column, ty) in BUILD_COLUMNS_V4 {
        if !has_column(conn, "builds", column)? {
            conn.execute_batch(&format!("ALTER TABLE builds ADD COLUMN {column} {ty} NULL"))?;
        }
    }
    conn.execute_batch(
        "UPDATE builds SET team_id = CASE WHEN win THEN 100 ELSE 200 END WHERE team_id IS NULL",
    )?;
    Ok(())
}

/// Version 5: per-patch aggregates kept forever (a few KB per patch), filled
/// just before a patch leaves the crawl window (see `patch_stats.rs`).
/// `patch_champion_stats`: one row per (patch, champion, role, tier) with
/// games and wins from `builds`; bans carry no role, so they live on rows
/// with `role = ''`. `patch_totals`: matches per (patch, tier), the
/// denominator of pick and ban rates.
fn v5_patch_stats(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS patch_champion_stats(
           patch TEXT NOT NULL,
           champion_id INTEGER NOT NULL,
           role TEXT NOT NULL,
           tier_rank INTEGER NOT NULL,
           games INTEGER NOT NULL,
           wins INTEGER NOT NULL,
           bans INTEGER NOT NULL,
           PRIMARY KEY(patch, champion_id, role, tier_rank)
         );
         CREATE TABLE IF NOT EXISTS patch_totals(
           patch TEXT NOT NULL,
           tier_rank INTEGER NOT NULL,
           matches INTEGER NOT NULL,
           PRIMARY KEY(patch, tier_rank)
         );",
    )?;
    Ok(())
}

/// Version 6: classements (league-v4 apex lists) kept in the base so the
/// endpoint never calls Riot. `ladder_entries`: one row per (queue, player)
/// with the tier list it came from; `ladder_fetched`: when each (queue, tier)
/// list was last read; `ladder_names`: Riot IDs resolved in the background
/// (cached 7 days) and, for podium players, the profile icon.
fn v6_ladder(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS ladder_entries(
           queue TEXT NOT NULL,
           puuid TEXT NOT NULL,
           tier TEXT NOT NULL,
           lp INTEGER NOT NULL,
           wins INTEGER NOT NULL,
           losses INTEGER NOT NULL,
           PRIMARY KEY(queue, puuid)
         );
         CREATE INDEX IF NOT EXISTS idx_ladder_entries_tier ON ladder_entries(queue, tier);
         CREATE TABLE IF NOT EXISTS ladder_fetched(
           queue TEXT NOT NULL,
           tier TEXT NOT NULL,
           fetched_at INTEGER NOT NULL,
           PRIMARY KEY(queue, tier)
         );
         CREATE TABLE IF NOT EXISTS ladder_names(
           puuid TEXT PRIMARY KEY,
           game_name TEXT NOT NULL,
           tag_line TEXT NOT NULL,
           resolved_at INTEGER NOT NULL,
           profile_icon_id INTEGER NULL,
           icon_at INTEGER NULL
         );",
    )?;
    Ok(())
}

/// Version 7: persistent exclusion list. `hpl-server forget` records the
/// puuid here; the crawler, the ladder task and the purge keep it out of the
/// base for good (it holds a puuid and a date, nothing else).
fn v7_forgotten_puuids(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS forgotten_puuids(
           puuid TEXT PRIMARY KEY,
           forgotten_at INTEGER NOT NULL
         );",
    )?;
    Ok(())
}

/// Version 8: season import. `season_players`: who asked, and where the
/// listing of their match ids stands. `season_games`: one compact row per
/// (player, game), independent of `match_summaries` and its retention; a row
/// with `state = 0` is a game still to download (the queue survives restarts).
fn v8_season(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS season_players(
           puuid TEXT PRIMARY KEY,
           requested_at INTEGER NOT NULL,
           season_start INTEGER NOT NULL,
           since INTEGER NOT NULL,
           list_offset INTEGER NOT NULL DEFAULT 0,
           list_began INTEGER NULL,
           synced_at INTEGER NULL,
           refresh INTEGER NOT NULL DEFAULT 0,
           served INTEGER NOT NULL DEFAULT 0,
           consulted INTEGER NOT NULL DEFAULT 0,
           truncated INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS season_games(
           puuid TEXT NOT NULL,
           match_id TEXT NOT NULL,
           state INTEGER NOT NULL DEFAULT 0,
           attempts INTEGER NOT NULL DEFAULT 0,
           retry_at INTEGER NOT NULL DEFAULT 0,
           queue_id INTEGER NULL,
           duration_s INTEGER NULL,
           champion_id INTEGER NULL,
           champion_name TEXT NULL,
           role TEXT NULL,
           win INTEGER NULL,
           remake INTEGER NULL,
           kills INTEGER NULL,
           deaths INTEGER NULL,
           assists INTEGER NULL,
           cs INTEGER NULL,
           PRIMARY KEY(puuid, match_id)
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS idx_season_games_pending
           ON season_games(puuid) WHERE state = 0;
         -- Only tables added: a binary that knows version 7 can still use this.
         CREATE TABLE IF NOT EXISTS schema_compat(
           version INTEGER NOT NULL,
           min_version INTEGER NOT NULL
         );
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(8, 7);",
    )?;
    Ok(())
}

/// Version 9: the tier list reads a whole patch of `builds` and `bans`; with
/// `win` and `champion_id` in the index it no longer opens each row (4.2 s ->
/// 0.3 s on 250 000 games). Same names and same leading columns, so older
/// binaries are not affected.
fn v9_covering_indexes(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DROP INDEX IF EXISTS idx_builds_tier;
         CREATE INDEX idx_builds_tier ON builds(patch, champion_id, role, tier_rank, win);
         DROP INDEX IF EXISTS idx_bans_match;
         CREATE INDEX idx_bans_match ON bans(match_id, champion_id);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(9, 7);",
    )?;
    Ok(())
}

/// Version 10: picks, bans and duos of the crawled patches, already added up.
/// Triggers keep them, so that they stay right whoever writes, an older binary
/// put back by the deploy script included. A total that falls to zero stays:
/// the reads skip it and [`Repo::delete_patches_except`] drops it.
///
/// [`Repo::delete_patches_except`]: super::Repo::delete_patches_except
fn v10_live_totals(conn: &Connection) -> Result<()> {
    conn.execute_batch(LIVE_TOTALS)?;
    Ok(())
}

const LIVE_TOTALS: &str = "
CREATE TABLE live_picks(
  patch TEXT NOT NULL, tier_rank INTEGER NOT NULL, champion_id INTEGER NOT NULL,
  role TEXT NOT NULL, games INTEGER NOT NULL, wins INTEGER NOT NULL,
  PRIMARY KEY(patch, tier_rank, champion_id, role)) WITHOUT ROWID;
CREATE TABLE live_bans(
  patch TEXT NOT NULL, tier_rank INTEGER NOT NULL, champion_id INTEGER NOT NULL,
  bans INTEGER NOT NULL,
  PRIMARY KEY(patch, tier_rank, champion_id)) WITHOUT ROWID;
CREATE TABLE live_duos(
  patch TEXT NOT NULL, role1 TEXT NOT NULL, role2 TEXT NOT NULL, tier_rank INTEGER NOT NULL,
  champion1 INTEGER NOT NULL, champion2 INTEGER NOT NULL,
  games INTEGER NOT NULL, wins INTEGER NOT NULL,
  PRIMARY KEY(patch, role1, role2, tier_rank, champion1, champion2)) WITHOUT ROWID;

INSERT INTO live_picks
  SELECT patch, tier_rank, champion_id, role, COUNT(*), SUM(win) FROM builds
  GROUP BY 1, 2, 3, 4;
INSERT INTO live_bans
  SELECT m.patch, m.tier_rank, b.champion_id, COUNT(*)
  FROM bans b JOIN matches m ON m.match_id = b.match_id
  WHERE m.patch IS NOT NULL GROUP BY 1, 2, 3;
INSERT INTO live_duos
  SELECT a.patch, a.role, b.role, a.tier_rank, a.champion_id, b.champion_id, COUNT(*), SUM(a.win)
  FROM builds a JOIN builds b
    ON b.match_id = a.match_id AND b.win = a.win AND a.role < b.role
  GROUP BY 1, 2, 3, 4, 5, 6;

-- A game stored again takes the old row out first: `OR REPLACE` alone would
-- drop it without telling the triggers.
CREATE TRIGGER builds_replaced BEFORE INSERT ON builds BEGIN
  DELETE FROM builds WHERE match_id = NEW.match_id AND champion_id = NEW.champion_id;
END;
CREATE TRIGGER builds_added AFTER INSERT ON builds BEGIN
    INSERT INTO live_picks(patch, tier_rank, champion_id, role, games, wins)
    VALUES(NEW.patch, NEW.tier_rank, NEW.champion_id, NEW.role, 1, NEW.win)
    ON CONFLICT DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins;
    INSERT INTO live_duos(patch, role1, role2, tier_rank, champion1, champion2, games, wins)
    SELECT CASE WHEN NEW.role < o.role THEN NEW.patch ELSE o.patch END,
      min(NEW.role, o.role), max(NEW.role, o.role),
      CASE WHEN NEW.role < o.role THEN NEW.tier_rank ELSE o.tier_rank END,
      CASE WHEN NEW.role < o.role THEN NEW.champion_id ELSE o.champion_id END,
      CASE WHEN NEW.role < o.role THEN o.champion_id ELSE NEW.champion_id END,
      1, NEW.win
    FROM builds o
    WHERE o.match_id = NEW.match_id AND o.champion_id <> NEW.champion_id
      AND o.win = NEW.win AND o.role <> NEW.role
    ON CONFLICT DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins;
END;
CREATE TRIGGER builds_gone AFTER DELETE ON builds BEGIN
    INSERT INTO live_picks(patch, tier_rank, champion_id, role, games, wins)
    VALUES(OLD.patch, OLD.tier_rank, OLD.champion_id, OLD.role, -1, -OLD.win)
    ON CONFLICT DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins;
    INSERT INTO live_duos(patch, role1, role2, tier_rank, champion1, champion2, games, wins)
    SELECT CASE WHEN OLD.role < o.role THEN OLD.patch ELSE o.patch END,
      min(OLD.role, o.role), max(OLD.role, o.role),
      CASE WHEN OLD.role < o.role THEN OLD.tier_rank ELSE o.tier_rank END,
      CASE WHEN OLD.role < o.role THEN OLD.champion_id ELSE o.champion_id END,
      CASE WHEN OLD.role < o.role THEN o.champion_id ELSE OLD.champion_id END,
      -1, -OLD.win
    FROM builds o
    WHERE o.match_id = OLD.match_id AND o.champion_id <> OLD.champion_id
      AND o.win = OLD.win AND o.role <> OLD.role
    ON CONFLICT DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins;
END;
CREATE TRIGGER bans_added AFTER INSERT ON bans BEGIN
    INSERT INTO live_bans(patch, tier_rank, champion_id, bans)
    SELECT m.patch, m.tier_rank, NEW.champion_id, 1 FROM matches m
    WHERE m.match_id = NEW.match_id AND m.patch IS NOT NULL
    ON CONFLICT DO UPDATE SET bans = bans + excluded.bans;
END;
CREATE TRIGGER bans_gone AFTER DELETE ON bans BEGIN
    INSERT INTO live_bans(patch, tier_rank, champion_id, bans)
    SELECT m.patch, m.tier_rank, OLD.champion_id, -1 FROM matches m
    WHERE m.match_id = OLD.match_id AND m.patch IS NOT NULL
    ON CONFLICT DO UPDATE SET bans = bans + excluded.bans;
END;
CREATE TRIGGER matches_moved AFTER UPDATE OF patch, tier_rank ON matches
WHEN OLD.patch IS NOT NEW.patch OR OLD.tier_rank <> NEW.tier_rank BEGIN
    INSERT INTO live_bans(patch, tier_rank, champion_id, bans)
    SELECT OLD.patch, OLD.tier_rank, champion_id, -COUNT(*) FROM bans
    WHERE match_id = OLD.match_id AND OLD.patch IS NOT NULL GROUP BY champion_id
    ON CONFLICT DO UPDATE SET bans = bans + excluded.bans;
    INSERT INTO live_bans(patch, tier_rank, champion_id, bans)
    SELECT NEW.patch, NEW.tier_rank, champion_id, COUNT(*) FROM bans
    WHERE match_id = NEW.match_id AND NEW.patch IS NOT NULL GROUP BY champion_id
    ON CONFLICT DO UPDATE SET bans = bans + excluded.bans;
END;
-- While the match still says which totals its bans are in.
CREATE TRIGGER matches_gone BEFORE DELETE ON matches BEGIN
  DELETE FROM bans WHERE match_id = OLD.match_id;
END;

DELETE FROM schema_compat;
INSERT INTO schema_compat VALUES(10, 7);
";

/// What the crawler keeps across restarts (the seed round). Only adds a table:
/// the previous binaries do not see it.
fn v11_crawler_state(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS crawler_state(
           key TEXT PRIMARY KEY, value TEXT NOT NULL);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(11, 7);",
    )?;
    Ok(())
}

/// Timelines of the games a player opened (no puuid inside; `body` NULL:
/// unavailable). Only adds a table: the previous binaries do not see it.
fn v12_match_timelines(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS match_timelines(
           match_id TEXT PRIMARY KEY,
           game_creation INTEGER NOT NULL,
           body TEXT);
         CREATE INDEX IF NOT EXISTS match_timelines_by_date ON match_timelines(game_creation);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(12, 7);",
    )?;
    Ok(())
}

/// Dragon soul of each match, read from the timeline the crawler already asks
/// for. NULL (older games) is unknown, never « no soul ». Nullable columns: the
/// previous binaries, which name their columns, ignore them.
fn v13_match_souls(conn: &Connection) -> Result<()> {
    for (column, ty) in [("soul", "TEXT"), ("soul_team", "INTEGER")] {
        if !has_column(conn, "matches", column)? {
            conn.execute_batch(&format!(
                "ALTER TABLE matches ADD COLUMN {column} {ty} NULL"
            ))?;
        }
    }
    conn.execute_batch(
        "DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(13, 7);",
    )?;
    Ok(())
}

/// Data Studio sums (see `db/studio.rs`), filled from the stored builds for the
/// figures they hold. Only adds tables: older binaries ignore them.
fn v14_studio(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS studio_sums(
           metric TEXT NOT NULL, patch TEXT NOT NULL, role TEXT NOT NULL,
           tier_rank INTEGER NOT NULL, champion_id INTEGER NOT NULL,
           games INTEGER NOT NULL, total INTEGER NOT NULL, seconds INTEGER NOT NULL,
           PRIMARY KEY(metric, patch, role, tier_rank, champion_id)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS studio_since(
           patch TEXT NOT NULL, metric TEXT NOT NULL, first_ms INTEGER NOT NULL,
           PRIMARY KEY(patch, metric)
         ) WITHOUT ROWID;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(14, 7);",
    )?;
    super::studio::backfill(conn)
}

/// Games of the apex players (see `db/otp.rs`). The two triggers erase the rows
/// whatever binary deletes a match or forgets a player, so an older one still
/// honours an erasure.
fn v15_apex_games(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS apex_games(
           match_id TEXT NOT NULL, puuid TEXT NOT NULL, patch TEXT NOT NULL,
           champion_id INTEGER NOT NULL, role TEXT NULL, win INTEGER NOT NULL,
           kills INTEGER NULL, deaths INTEGER NULL, assists INTEGER NULL,
           PRIMARY KEY(match_id, puuid)
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS apex_games_champion ON apex_games(champion_id, puuid);
         CREATE TRIGGER IF NOT EXISTS apex_match_gone AFTER DELETE ON matches
           BEGIN DELETE FROM apex_games WHERE match_id = OLD.match_id; END;
         CREATE TRIGGER IF NOT EXISTS apex_player_forgotten AFTER INSERT ON forgotten_puuids
           BEGIN DELETE FROM apex_games WHERE puuid = NEW.puuid; END;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(15, 7);",
    )?;
    Ok(())
}

/// ARAM and Flex, apart from the solo tables: no existing query reads these,
/// and none holds a player identifier. Additive, so a version 7 binary that
/// reads `schema_compat` can still open the database.
fn v16_modes(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS mode_matches(
           match_id TEXT PRIMARY KEY, queue_id INTEGER NOT NULL, patch TEXT NOT NULL,
           created INTEGER NOT NULL, state INTEGER NOT NULL
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS mode_matches_queue
           ON mode_matches(queue_id, patch, state, created);
         CREATE TABLE IF NOT EXISTS mode_picks(
           queue_id INTEGER NOT NULL, patch TEXT NOT NULL, role TEXT NOT NULL,
           champion_id INTEGER NOT NULL, games INTEGER NOT NULL, wins INTEGER NOT NULL,
           pentas INTEGER NOT NULL,
           PRIMARY KEY(queue_id, patch, champion_id, role)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS mode_choices(
           queue_id INTEGER NOT NULL, patch TEXT NOT NULL, role TEXT NOT NULL,
           champion_id INTEGER NOT NULL, kind TEXT NOT NULL, choice INTEGER NOT NULL,
           games INTEGER NOT NULL, wins INTEGER NOT NULL,
           PRIMARY KEY(queue_id, patch, champion_id, role, kind, choice)
         ) WITHOUT ROWID;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(16, 7);",
    )?;
    Ok(())
}

/// Pro Builds (see `pros.rs`). Additive; the trigger erases a forgotten
/// player's games whatever binary records the erasure.
fn v17_pros(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS pro_accounts(
           name TEXT NOT NULL, tag TEXT NOT NULL, puuid TEXT NULL, state INTEGER NOT NULL,
           checked_at INTEGER NOT NULL, polled_at INTEGER NOT NULL,
           PRIMARY KEY(name, tag)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS pro_games(
           match_id TEXT NOT NULL, puuid TEXT NOT NULL, played_at INTEGER NOT NULL,
           champion_id INTEGER NOT NULL, role TEXT NULL, body TEXT NULL,
           PRIMARY KEY(match_id, puuid)
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS pro_games_champion ON pro_games(champion_id, played_at);
         CREATE TRIGGER IF NOT EXISTS pro_player_forgotten AFTER INSERT ON forgotten_puuids
           BEGIN
             DELETE FROM pro_games WHERE puuid = NEW.puuid;
             DELETE FROM pro_accounts WHERE puuid = NEW.puuid;
           END;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(17, 7);",
    )?;
    Ok(())
}

/// Side split of the Data Studio sums. `sided_*` counts the games added since
/// the columns exist (earlier ones have no side kept), `blue_*` those of the
/// blue side. Columns with a default: a v17 binary still writes and reads.
fn v18_studio_sides(conn: &Connection) -> Result<()> {
    for column in ["sided_games", "sided_total", "blue_games", "blue_total"] {
        if !has_column(conn, "studio_sums", column)? {
            conn.execute_batch(&format!(
                "ALTER TABLE studio_sums ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0"
            ))?;
        }
    }
    conn.execute_batch(
        "DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(18, 7);",
    )?;
    Ok(())
}

/// Damage to champions by type, per patch and champion (`db/damage.rs`). Starts
/// empty: the games already stored do not tell the types. Only adds a table.
fn v24_damage_by_type(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS damage_sums(
           patch TEXT NOT NULL, champion_id INTEGER NOT NULL, games INTEGER NOT NULL,
           physical INTEGER NOT NULL, magic INTEGER NOT NULL, raw INTEGER NOT NULL,
           PRIMARY KEY(patch, champion_id)
         ) WITHOUT ROWID;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(24, 7);",
    )?;
    Ok(())
}

/// Takes the database back to before version 10 (tests).
#[cfg(test)]
pub(super) fn drop_totals(conn: &Connection) {
    conn.execute_batch(
        "DROP TRIGGER IF EXISTS builds_replaced; DROP TRIGGER IF EXISTS builds_added;
         DROP TRIGGER IF EXISTS builds_gone; DROP TRIGGER IF EXISTS bans_added;
         DROP TRIGGER IF EXISTS bans_gone; DROP TRIGGER IF EXISTS matches_moved;
         DROP TRIGGER IF EXISTS matches_gone; DROP TABLE IF EXISTS live_picks;
         DROP TABLE IF EXISTS live_bans; DROP TABLE IF EXISTS live_duos;",
    )
    .unwrap();
}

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

const INDEXES: &str = "
CREATE INDEX IF NOT EXISTS idx_bans_match ON bans(match_id);
DROP INDEX IF EXISTS idx_builds_lookup;
CREATE INDEX IF NOT EXISTS idx_builds_tier ON builds(patch, champion_id, role, tier_rank);
CREATE INDEX IF NOT EXISTS idx_matches_tier ON matches(patch, tier_rank);
CREATE INDEX IF NOT EXISTS idx_players_tier ON players(tier, last_crawled_at);
";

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

/// Before the date index existed, `match_summaries` was also filled by the
/// crawler (about 4 KB per crawled match). It is only a cache, so an old table
/// (no index yet) is dropped, once, at startup: SQLite frees every page of the
/// table synchronously, so a large legacy table can delay that one startup,
/// and the file does not shrink (the pages are reused). No VACUUM, no scan.
/// The table is then recreated with its index and filled again by history
/// requests only.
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

/// The devices of `DEVICE_GATE`. Only adds a table.
fn v19_devices(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS devices(
           hash TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL,
           admin INTEGER NOT NULL, created_at INTEGER NOT NULL,
           last_seen_at INTEGER NOT NULL
         ) WITHOUT ROWID;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(19, 7);",
    )?;
    Ok(())
}

/// Up to 0.63.0 a champion banned by both teams was stored twice, which raised
/// its ban rate. One pass over `bans`; the triggers take each row removed out of
/// `live_bans`. Patches already purged keep their inflated totals: the games
/// that would tell the duplicates apart are gone.
fn v20_one_ban_per_game(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DELETE FROM bans WHERE rowid IN (
           SELECT rowid FROM (
             SELECT rowid, ROW_NUMBER() OVER (PARTITION BY match_id, champion_id) AS n
             FROM bans)
           WHERE n > 1);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(20, 7);",
    )?;
    Ok(())
}

/// Up to 0.64.0 the solo crawl counted remakes. Their rows go, the triggers
/// taking them out of the `live_*` totals (bans first, while the match still
/// says which totals they are in); the match stays as only seen, so it is not
/// downloaded again. Rows without a duration cannot be told apart and stay.
fn v21_no_remakes(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TEMP TABLE remakes(match_id TEXT PRIMARY KEY) WITHOUT ROWID;
         INSERT OR IGNORE INTO remakes SELECT match_id FROM builds WHERE duration_s < 300;
         DELETE FROM bans WHERE match_id IN (SELECT match_id FROM remakes);
         DELETE FROM builds WHERE match_id IN (SELECT match_id FROM remakes);
         UPDATE matches SET patch = NULL, seen_at = COALESCE(game_creation, 0),
           game_creation = NULL, soul = NULL, soul_team = NULL
         WHERE match_id IN (SELECT match_id FROM remakes);
         DROP TABLE remakes;
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(21, 7);",
    )?;
    Ok(())
}

/// Deaths before ten minutes per seat of a game, read from its timeline in the
/// background (NULL: Riot has no timeline). Only adds a table.
fn v22_early_deaths(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS early_deaths(
           match_id TEXT PRIMARY KEY,
           game_creation INTEGER NOT NULL,
           deaths TEXT);
         CREATE INDEX IF NOT EXISTS early_deaths_by_date ON early_deaths(game_creation);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(22, 7);",
    )?;
    Ok(())
}

/// Whether a row's skill order is known (NULL: stored before, judged from its
/// path), when each player was last listed (the ones already there start their
/// delay now), and the player index widened to give the next one unsorted.
fn v23_skill_order_and_player_listing(conn: &Connection) -> Result<()> {
    if !has_column(conn, "builds", "skill_order_known")? {
        conn.execute_batch("ALTER TABLE builds ADD COLUMN skill_order_known INTEGER NULL")?;
    }
    if !has_column(conn, "players", "seen_at")? {
        conn.execute_batch("ALTER TABLE players ADD COLUMN seen_at INTEGER NULL")?;
    }
    conn.execute_batch(
        "UPDATE players SET seen_at = CAST(strftime('%s', 'now') AS INTEGER) WHERE seen_at IS NULL;
         DROP INDEX IF EXISTS idx_players_tier;
         CREATE INDEX idx_players_tier ON players(tier, last_crawled_at, puuid);
         DELETE FROM schema_compat;
         INSERT INTO schema_compat VALUES(23, 7);",
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v3_adds_seen_at_and_indexes_to_a_v2_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        v1_base_schema(&conn).unwrap();
        v2_indexes(&conn).unwrap();
        conn.execute_batch(
            "PRAGMA user_version = 2;
             INSERT INTO matches(match_id) VALUES('seen');
             INSERT INTO matches(match_id, patch, game_creation) VALUES('full', '26.9', 5);",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        assert!(has_column(&conn, "matches", "seen_at").unwrap());
        let stamp = |id: &str| -> Option<i64> {
            conn.query_row(
                "SELECT seen_at FROM matches WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert!(stamp("seen").is_some_and(|t| t > 1_700_000_000_000));
        assert_eq!(stamp("full"), None);
        for name in ["idx_bans_champion", "idx_matches_seen"] {
            let found: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                    [name],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(found, "{name}");
        }
    }

    #[test]
    fn v4_adds_build_columns_and_deduces_team_id_from_win() {
        let mut conn = Connection::open_in_memory().unwrap();
        v1_base_schema(&conn).unwrap();
        v2_indexes(&conn).unwrap();
        v3_seen_at_and_lookup_indexes(&conn).unwrap();
        conn.execute_batch(
            "PRAGMA user_version = 3;
             INSERT INTO builds VALUES('m','26.9',1,'mid',1,8100,8200,'[]','[]','[4,14]','[]','[]','[]',NULL,'[]','[]',6);
             INSERT INTO builds VALUES('m','26.9',2,'top',0,8100,8200,'[]','[]','[4,14]','[]','[]','[]',NULL,'[]','[]',6);",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        for (column, _) in BUILD_COLUMNS_V4 {
            assert!(has_column(&conn, "builds", column).unwrap(), "{column}");
        }
        let row = |champ: i64| -> (Option<i64>, Option<i64>, Option<String>) {
            conn.query_row(
                "SELECT team_id, kills, platform FROM builds WHERE champion_id = ?1",
                [champ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(row(1), (Some(100), None, None));
        assert_eq!(row(2), (Some(200), None, None));
        // Running again changes nothing.
        v4_build_columns(&conn).unwrap();
        assert_eq!(row(1), (Some(100), None, None));
    }

    #[test]
    fn v5_adds_patch_tables_to_a_v4_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        v1_base_schema(&conn).unwrap();
        v2_indexes(&conn).unwrap();
        v3_seen_at_and_lookup_indexes(&conn).unwrap();
        v4_build_columns(&conn).unwrap();
        conn.execute_batch(
            "PRAGMA user_version = 4;
             INSERT INTO matches(match_id, patch, game_creation, tier_rank) VALUES('m','26.9',1,6);",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        for t in ["patch_champion_stats", "patch_totals"] {
            let n: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(n, 0);
        }
        // Existing data is untouched.
        let m: i64 = conn
            .query_row("SELECT COUNT(*) FROM matches", [], |r| r.get(0))
            .unwrap();
        assert_eq!(m, 1);
    }

    #[test]
    fn v6_adds_ladder_tables_to_a_v5_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &MIGRATIONS[..5] {
            m(&conn).unwrap();
        }
        conn.execute_batch("PRAGMA user_version = 5;").unwrap();
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        for t in ["ladder_entries", "ladder_fetched", "ladder_names"] {
            let n: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(n, 0);
        }
    }

    #[test]
    fn v7_adds_the_exclusion_list_to_a_v6_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &MIGRATIONS[..6] {
            m(&conn).unwrap();
        }
        conn.execute_batch("PRAGMA user_version = 6;").unwrap();
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM forgotten_puuids", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn v21_takes_the_stored_remakes_out_of_every_figure() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &MIGRATIONS[..20] {
            m(&conn).unwrap();
        }
        let game = |id: &str, duration: &str| {
            format!(
                "INSERT INTO matches(match_id, patch, game_creation, tier_rank, soul, soul_team)
                 VALUES('{id}','26.9',5,6,'',0);
                 INSERT INTO bans VALUES('{id}',11);
                 INSERT INTO builds(match_id, patch, champion_id, role, win, primary_style_id,
                   sub_style_id, perk_ids, shard_ids, spells, start_items, core_items,
                   core_times_min, skill_path, skill_max_order, tier_rank, duration_s)
                 VALUES('{id}','26.9',1,'mid',1,0,0,'[]','[]','[]','[]','[]','[]','[]','[]',6,{duration}),
                       ('{id}','26.9',2,'top',1,0,0,'[]','[]','[]','[]','[]','[]','[]','[]',6,{duration});"
            )
        };
        let sql = [
            game("long", "1800"),
            game("remake", "120"),
            game("old", "NULL"),
        ]
        .concat();
        conn.execute_batch(&format!("{sql} PRAGMA user_version = 20;"))
            .unwrap();
        run(&mut conn).unwrap();
        let n = |sql: &str| -> i64 { conn.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(n("SELECT COUNT(*) FROM builds"), 4);
        assert_eq!(n("SELECT COUNT(*) FROM bans"), 2);
        assert_eq!(n("SELECT SUM(games) FROM live_picks"), 4);
        assert_eq!(n("SELECT SUM(bans) FROM live_bans"), 2);
        assert_eq!(n("SELECT SUM(games) FROM live_duos"), 2);
        // Still known, so never downloaded again, and purged like any seen game.
        assert_eq!(
            n(
                "SELECT COUNT(*) FROM matches WHERE match_id = 'remake' AND seen_at = 5
               AND patch IS NULL AND game_creation IS NULL AND soul IS NULL"
            ),
            1
        );
        assert_eq!(n("SELECT COUNT(*) FROM matches WHERE patch IS NOT NULL"), 2);
        assert_eq!(
            n("SELECT min_version FROM schema_compat WHERE version = 24"),
            7
        );
    }

    #[test]
    fn v20_counts_a_champion_banned_by_both_teams_once() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &MIGRATIONS[..19] {
            m(&conn).unwrap();
        }
        // As stored up to 0.63.0: one row per ban of either team.
        conn.execute_batch(
            "INSERT INTO matches(match_id, patch, game_creation, tier_rank)
               VALUES('a', '26.9', 1, 6), ('b', '26.9', 1, 6);
             INSERT INTO bans(match_id, champion_id)
               VALUES('a', 7), ('a', 7), ('a', 8), ('b', 7);
             PRAGMA user_version = 19;",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(count("SELECT COUNT(*) FROM bans"), 3);
        assert_eq!(
            count("SELECT SUM(bans) FROM live_bans WHERE champion_id = 7"),
            2
        );
        assert_eq!(
            count("SELECT SUM(bans) FROM live_bans WHERE champion_id = 8"),
            1
        );
    }

    /// A database as a later release leaves it: one more table, a higher
    /// version and, when `declared` is set, its compatibility record.
    fn newer_database(found: i64, declared: Option<(i64, i64)>) -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        run(&mut conn).unwrap();
        conn.execute_batch(&format!(
            "DROP TABLE schema_compat;
             CREATE TABLE later(x INTEGER);
             INSERT INTO tracked_players VALUES('p', 1);
             PRAGMA user_version = {found};"
        ))
        .unwrap();
        if let Some((version, min_version)) = declared {
            conn.execute_batch(&format!(
                "CREATE TABLE schema_compat(version INTEGER NOT NULL, min_version INTEGER NOT NULL);
                 INSERT INTO schema_compat VALUES({version}, {min_version});"
            ))
            .unwrap();
        }
        conn
    }

    #[test]
    fn a_newer_database_that_declares_this_binary_compatible_is_opened_untouched() {
        let next = LATEST + 1;
        let mut conn = newer_database(next, Some((next, LATEST)));
        run(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, next);
        // Through the repository too: reads and writes work.
        let repo = super::super::Repo::from_connection(conn).unwrap();
        repo.touch_tracked("q", 2).unwrap();
        assert_eq!(repo.tracked_since(0).unwrap(), ["p", "q"]);
    }

    #[test]
    fn a_newer_database_is_never_accepted_without_a_matching_declaration() {
        let next = LATEST + 1;
        for (found, declared) in [
            // Nothing declared.
            (next, None),
            // Declared for an earlier version: a later migration said nothing.
            (next + 1, Some((next, LATEST))),
            // This binary is older than the oldest one declared able to use it.
            (next, Some((next, LATEST + 1))),
        ] {
            let mut conn = newer_database(found, declared);
            let err = run(&mut conn).unwrap_err();
            assert!(
                matches!(err, DbError::SchemaTooNew { found: f, max } if f == found && max == LATEST),
                "{found} {declared:?} : {err}"
            );
        }
    }

    #[test]
    fn v8_adds_the_season_tables_to_a_v7_database_and_keeps_its_data() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &MIGRATIONS[..7] {
            m(&conn).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version = 7;
             INSERT INTO match_summaries VALUES('EUW1_1', 5, '{}');
             INSERT INTO tracked_players VALUES('p', 1);",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let count = |t: &str| -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!((count("season_players"), count("season_games")), (0, 0));
        assert_eq!((count("match_summaries"), count("tracked_players")), (1, 1));
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
    }

    #[test]
    fn migration_12_adds_the_timelines_and_keeps_the_games() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..11]).unwrap();
        conn.execute_batch("INSERT INTO match_summaries VALUES('M1', 5, '{}');")
            .unwrap();
        run(&mut conn).unwrap();
        let n: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM match_summaries) + (SELECT COUNT(*) FROM match_timelines)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1);
        // The previous binary (11 migrations) still starts on it.
        run_with(&mut conn, &MIGRATIONS[..11]).unwrap();
    }

    #[test]
    fn migration_13_adds_the_soul_as_unknown_for_older_games() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..12]).unwrap();
        conn.execute_batch("INSERT INTO matches(match_id, patch) VALUES('M1', '26.9');")
            .unwrap();
        run(&mut conn).unwrap();
        let soul: (Option<String>, Option<u32>) = conn
            .query_row("SELECT soul, soul_team FROM matches", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(soul, (None, None));
        // The previous binary (12 migrations) still starts, and still stores.
        run_with(&mut conn, &MIGRATIONS[..12]).unwrap();
        conn.execute_batch(
            "INSERT INTO matches(match_id, patch, game_creation, tier_rank) VALUES('M2', '26.9', 1, 6);",
        )
        .unwrap();
    }

    #[test]
    fn migration_14_fills_the_studio_from_the_stored_builds() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..13]).unwrap();
        conn.execute_batch(
            "INSERT INTO matches(match_id, patch, game_creation, tier_rank)
               VALUES('M1', '26.9', 77, 6);
             INSERT INTO builds(match_id, patch, champion_id, role, win, primary_style_id,
               sub_style_id, perk_ids, shard_ids, spells, start_items, core_items,
               core_times_min, boots, skill_path, skill_max_order, tier_rank, team_id,
               duration_s, platform, kills)
               VALUES('M1', '26.9', 1, 'mid', 1, 0, 0, '[]', '[]', '[4,14]', '[]', '[]',
               '[]', NULL, '[]', '[]', 6, 100, 1800, 'euw1', 3);",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let kills: (i64, i64, i64) = conn
            .query_row(
                "SELECT games, total, seconds FROM studio_sums WHERE metric = 'kills'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(kills, (1, 3, 1800));
        let since: i64 = conn
            .query_row(
                "SELECT first_ms FROM studio_since WHERE metric = 'kills'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(since, 77);
        // The previous binary (13 migrations) still starts.
        run_with(&mut conn, &MIGRATIONS[..13]).unwrap();
    }

    #[test]
    fn migration_15_keeps_erasing_under_the_previous_binary() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..14]).unwrap();
        run(&mut conn).unwrap();
        conn.execute_batch(
            "INSERT INTO matches(match_id, patch) VALUES('M1', '26.10'), ('M2', '26.10');
             INSERT INTO apex_games(match_id, puuid, patch, champion_id, win)
               VALUES('M1', 'a', '26.10', 1, 1), ('M2', 'b', '26.10', 1, 0);",
        )
        .unwrap();
        // The previous binary (14 migrations) knows nothing of `apex_games`.
        run_with(&mut conn, &MIGRATIONS[..14]).unwrap();
        conn.execute_batch(
            "DELETE FROM matches WHERE match_id = 'M1';
             INSERT INTO forgotten_puuids(puuid, forgotten_at) VALUES('b', 1);",
        )
        .unwrap();
        let left: i64 = conn
            .query_row("SELECT COUNT(*) FROM apex_games", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn the_previous_binary_still_starts_on_a_v8_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        run(&mut conn).unwrap();
        conn.execute_batch("INSERT INTO tracked_players VALUES('p', 1)")
            .unwrap();
        // The binaries of the previous deliveries know migrations 1 to 10 (the
        // deploy script rolls back to them), 1 to 9 or 1 to 7.
        run_with(&mut conn, &MIGRATIONS[..23]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..22]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..21]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..19]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..18]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..15]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..14]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..13]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..12]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..11]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..10]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..9]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..8]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..7]).unwrap();
        let declared: (i64, i64) = conn
            .query_row("SELECT version, min_version FROM schema_compat", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(declared, (24, 7));
        // Anything older is still refused.
        assert!(run_with(&mut conn, &MIGRATIONS[..6]).is_err());
    }

    #[test]
    fn v15_database_gains_the_mode_tables_and_keeps_its_games() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..18]).unwrap();
        run_with(&mut conn, &MIGRATIONS[..15]).unwrap();
        conn.execute_batch("INSERT INTO tracked_players VALUES('p', 1)")
            .unwrap();
        run(&mut conn).unwrap();
        for table in ["mode_matches", "mode_picks", "mode_choices"] {
            let n: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(n, 0, "{table}");
            let puuid: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM pragma_table_info(?1) WHERE name LIKE '%puuid%'",
                    [table],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(puuid, 0, "{table}");
        }
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM tracked_players", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);
    }

    #[test]
    fn v23_keeps_every_player_and_starts_their_delay() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_with(&mut conn, &MIGRATIONS[..22]).unwrap();
        conn.execute_batch(
            "INSERT INTO players(puuid, tier, last_crawled_at) VALUES('a', 'GOLD', 5);
             INSERT INTO players(puuid, tier) VALUES('b', 'IRON');",
        )
        .unwrap();
        run(&mut conn).unwrap();
        let dated: i64 = conn
            .query_row("SELECT COUNT(*) FROM players WHERE seen_at > 0", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(dated, 2);
        // The previous binary inserts without the new columns.
        conn.execute_batch("INSERT INTO players(puuid, tier) VALUES('c', 'GOLD')")
            .unwrap();
    }
}
