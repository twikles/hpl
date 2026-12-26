//! Season import: followed players, the games still to download and the
//! compact rows the season stats are computed from.

use hpl_shared::{MatchParticipant, MatchSummary};
use rusqlite::{params, Connection, OptionalExtension};

use super::{parse_role, role_str, Repo, Result};
use crate::player::performance::GameLine;

const PENDING: i64 = 0;
const DONE: i64 = 1;
const UNAVAILABLE: i64 = 2;

/// Outcome of a follow request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeasonSlot {
    /// Already followed.
    Followed,
    /// Followed from now on.
    Created,
    Full,
    /// Too many new players lately.
    Throttled,
    Forgotten,
}

/// What a follow request is judged against (times in ms).
#[derive(Debug, Clone, Copy)]
pub struct FollowRules {
    pub now_ms: i64,
    pub season_start_s: i64,
    pub max_players: u32,
    /// Players not asked again since then can lose their slot...
    pub stale_before_ms: i64,
    /// ...and those nobody ever read, since then.
    pub unread_before_ms: i64,
    /// A list read before this is read again at once.
    pub resync_before_ms: i64,
    pub may_create: bool,
}

/// The bounds [`Repo::season_next_job`] works within (ms, but `now_s`).
#[derive(Debug, Clone, Copy)]
pub struct JobTimes {
    pub now_ms: i64,
    pub now_s: i64,
    pub stale_before_ms: i64,
    pub unread_before_ms: i64,
    pub resync_before_ms: i64,
}

/// Queues played on Summoner's Rift (draft, solo, blind, flex, quickplay):
/// what the season figures count when no queue is asked.
const RIFT_QUEUES: &str = "400, 420, 430, 440, 490";

/// The next unit of work, at most one Riot call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SeasonJob {
    /// One page of the ids started at or after `since`, from `offset`.
    List {
        puuid: String,
        since: i64,
        offset: u32,
    },
    /// One match to download.
    Fetch { puuid: String, match_id: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SeasonProgress {
    pub imported: u32,
    pub pending: u32,
    pub unavailable: u32,
    pub truncated: bool,
    pub synced_at: Option<i64>,
}

fn u32_of(n: i64) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// Records `p`'s line of match `m` if that player is followed: fills the
/// pending row, or adds it before their own list mentions the game.
fn fill(conn: &Connection, m: &MatchSummary, p: &MatchParticipant) -> Result<()> {
    conn.execute(
        "INSERT INTO season_games(puuid, match_id, state, queue_id, duration_s, champion_id,
           champion_name, role, win, remake, kills, deaths, assists, cs)
         SELECT puuid, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
           FROM season_players WHERE puuid = ?1
         ON CONFLICT(puuid, match_id) DO UPDATE SET
           state = ?3, queue_id = ?4, duration_s = ?5, champion_id = ?6, champion_name = ?7,
           role = ?8, win = ?9, remake = ?10, kills = ?11, deaths = ?12, assists = ?13, cs = ?14
         WHERE state = 0",
        params![
            p.puuid,
            m.match_id,
            DONE,
            m.queue_id,
            m.duration_s,
            p.champion_id,
            p.champion_name,
            p.role.map(role_str),
            p.win,
            m.remake,
            p.kills,
            p.deaths,
            p.assists,
            p.cs,
        ],
    )?;
    Ok(())
}

impl Repo {
    /// Follows `puuid`, or notes that it is asked again. When every slot is
    /// taken, one that [`FollowRules`] says has expired is reused.
    pub fn season_follow(&self, puuid: &str, rules: FollowRules) -> Result<SeasonSlot> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let forgotten = tx
            .query_row(
                "SELECT 1 FROM forgotten_puuids WHERE puuid = ?1",
                [puuid],
                |_| Ok(()),
            )
            .optional()?;
        if forgotten.is_some() {
            return Ok(SeasonSlot::Forgotten);
        }
        let known = tx.execute(
            "UPDATE season_players SET requested_at = ?2,
               refresh = refresh OR IFNULL(synced_at < ?3, 0)
             WHERE puuid = ?1",
            params![puuid, rules.now_ms, rules.resync_before_ms],
        )?;
        if known > 0 {
            tx.commit()?;
            return Ok(SeasonSlot::Followed);
        }
        if !rules.may_create {
            return Ok(SeasonSlot::Throttled);
        }
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM season_players", [], |r| r.get(0))?;
        if count >= i64::from(rules.max_players) {
            let expired: Option<String> = tx
                .query_row(
                    "SELECT puuid FROM season_players
                     WHERE requested_at < ?1 OR (NOT consulted AND requested_at < ?2)
                     ORDER BY consulted, requested_at LIMIT 1",
                    params![rules.stale_before_ms, rules.unread_before_ms],
                    |r| r.get(0),
                )
                .optional()?;
            // A lowered maximum is not worked around by reusing slots.
            let Some(expired) = expired.filter(|_| count == i64::from(rules.max_players)) else {
                return Ok(SeasonSlot::Full);
            };
            remove(&tx, &expired)?;
        }
        tx.execute(
            "INSERT INTO season_players(puuid, requested_at, season_start, since)
             VALUES(?1, ?2, ?3, ?3)",
            params![puuid, rules.now_ms, rules.season_start_s],
        )?;
        tx.commit()?;
        Ok(SeasonSlot::Created)
    }

    /// Someone read this player's import: the slot is not a mere reservation.
    /// It does not extend it, only a new request does.
    pub fn season_consulted(&self, puuid: &str) -> Result<()> {
        self.lock().execute(
            "UPDATE season_players SET consulted = 1 WHERE puuid = ?1 AND NOT consulted",
            [puuid],
        )?;
        Ok(())
    }

    /// At startup: a changed season drops every game and lists again. Rows of
    /// forgotten players go too (a binary rolled back to does not know them).
    pub fn season_align(&self, season_start_s: i64) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute_batch(
            "DELETE FROM season_games WHERE puuid IN (SELECT puuid FROM forgotten_puuids);
             DELETE FROM season_players WHERE puuid IN (SELECT puuid FROM forgotten_puuids);",
        )?;
        tx.execute(
            "DELETE FROM season_games WHERE puuid IN
               (SELECT puuid FROM season_players WHERE season_start != ?1)",
            [season_start_s],
        )?;
        tx.execute(
            "UPDATE season_players SET season_start = ?1, since = ?1, list_offset = 0,
               list_began = NULL, synced_at = NULL, refresh = 0, truncated = 0
             WHERE season_start != ?1",
            [season_start_s],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Next unit of work, players taking turns among those still wanted. A
    /// player's list comes before its games: it is read when never read,
    /// interrupted, asked again, or last read before the resync time. Games
    /// set aside wait for their time.
    pub fn season_next_job(&self, t: JobTimes) -> Result<Option<SeasonJob>> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        const LIST_DUE: &str =
            "(p.list_began IS NOT NULL OR p.refresh OR p.synced_at IS NULL OR p.synced_at <= ?2)";
        let next: Option<(String, bool, i64, i64)> = tx
            .query_row(
                &format!(
                    "SELECT p.puuid, {LIST_DUE}, p.since, p.list_offset FROM season_players p
                     WHERE p.requested_at >= ?1 AND (p.consulted OR p.requested_at >= ?3)
                       AND ({LIST_DUE} OR EXISTS(
                         SELECT 1 FROM season_games g
                         WHERE g.puuid = p.puuid AND g.state = 0 AND g.retry_at <= ?4))
                     ORDER BY p.served, p.puuid LIMIT 1"
                ),
                params![
                    t.stale_before_ms,
                    t.resync_before_ms,
                    t.unread_before_ms,
                    t.now_ms
                ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((puuid, list, since, offset)) = next else {
            return Ok(None);
        };
        tx.execute(
            "UPDATE season_players SET served = (SELECT MAX(served) FROM season_players) + 1
             WHERE puuid = ?1",
            [&puuid],
        )?;
        let job = if list {
            tx.execute(
                "UPDATE season_players SET list_began = IFNULL(list_began, ?2) WHERE puuid = ?1",
                params![puuid, t.now_s],
            )?;
            SeasonJob::List {
                puuid,
                since,
                offset: u32_of(offset),
            }
        } else {
            // Failed ones last, then newest first (longer ids are later ones).
            let match_id = tx.query_row(
                "SELECT match_id FROM season_games
                 WHERE puuid = ?1 AND state = 0 AND retry_at <= ?2
                 ORDER BY attempts, length(match_id) DESC, match_id DESC LIMIT 1",
                params![puuid, t.now_ms],
                |r| r.get(0),
            )?;
            SeasonJob::Fetch { puuid, match_id }
        };
        tx.commit()?;
        Ok(Some(job))
    }

    /// Queues the ids not known yet, then keeps the `max_games` newest.
    /// True when the oldest of `ids` fell past that cap: older pages would
    /// only be thrown away.
    pub fn season_queue(&self, puuid: &str, ids: &[String], max_games: u32) -> Result<bool> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        {
            // Nothing is queued for a player removed meanwhile.
            let mut insert = tx.prepare(
                "INSERT OR IGNORE INTO season_games(puuid, match_id)
                 SELECT puuid, ?2 FROM season_players WHERE puuid = ?1",
            )?;
            for id in ids {
                insert.execute(params![puuid, id])?;
            }
        }
        let cut = tx.execute(
            "DELETE FROM season_games WHERE puuid = ?1 AND match_id IN (
               SELECT match_id FROM season_games WHERE puuid = ?1
               ORDER BY length(match_id) DESC, match_id DESC LIMIT -1 OFFSET ?2)",
            params![puuid, max_games],
        )?;
        if cut > 0 {
            tx.execute(
                "UPDATE season_players SET truncated = 1 WHERE puuid = ?1",
                [puuid],
            )?;
        }
        let past_cap = cut > 0
            && match ids.last() {
                Some(oldest) => tx
                    .query_row(
                        "SELECT 1 FROM season_games WHERE puuid = ?1 AND match_id = ?2",
                        params![puuid, oldest],
                        |_| Ok(()),
                    )
                    .optional()?
                    .is_none(),
                None => true,
            };
        tx.commit()?;
        Ok(past_cap)
    }

    pub fn season_list_advance(&self, puuid: &str, offset: u32) -> Result<()> {
        self.lock().execute(
            "UPDATE season_players SET list_offset = ?2 WHERE puuid = ?1",
            params![puuid, offset],
        )?;
        Ok(())
    }

    /// The list is read to its end: the next pass only asks for the games
    /// since this one began, minus `margin_s` (games then in progress).
    pub fn season_list_done(&self, puuid: &str, now_ms: i64, margin_s: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE season_players SET since = MAX(season_start, list_began - ?3),
               list_offset = 0, list_began = NULL, synced_at = ?2, refresh = 0
             WHERE puuid = ?1 AND list_began IS NOT NULL",
            params![puuid, now_ms, margin_s],
        )?;
        Ok(())
    }

    /// Records `m` for every followed player of the game (friends playing
    /// together cost one download).
    pub fn season_fill(&self, m: &MatchSummary) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        if super::summaries::is_custom(m.queue_id) {
            tx.execute(
                "DELETE FROM season_games WHERE match_id = ?1",
                [&m.match_id],
            )?;
        }
        for p in m
            .participants
            .iter()
            .filter(|_| !super::summaries::is_custom(m.queue_id))
        {
            fill(&tx, m, p)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Gives up on one queued game.
    pub fn season_give_up(&self, puuid: &str, match_id: &str) -> Result<()> {
        self.lock().execute(
            "UPDATE season_games SET state = ?3 WHERE puuid = ?1 AND match_id = ?2 AND state = ?4",
            params![puuid, match_id, UNAVAILABLE, PENDING],
        )?;
        Ok(())
    }

    /// Counts a failed download; returns how many there were.
    pub fn season_attempt(&self, puuid: &str, match_id: &str) -> Result<u32> {
        let n: Option<i64> = self
            .lock()
            .query_row(
                "UPDATE season_games SET attempts = attempts + 1
                 WHERE puuid = ?1 AND match_id = ?2 RETURNING attempts",
                params![puuid, match_id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(n.map_or(u32::MAX, u32_of))
    }

    /// Leaves one queued game aside until `until_ms`.
    pub fn season_set_aside(&self, puuid: &str, match_id: &str, until_ms: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE season_games SET retry_at = ?3 WHERE puuid = ?1 AND match_id = ?2",
            params![puuid, match_id, until_ms],
        )?;
        Ok(())
    }

    /// `None` when the player is not followed.
    pub fn season_progress(&self, puuid: &str) -> Result<Option<SeasonProgress>> {
        let conn = self.read();
        let player = conn
            .query_row(
                "SELECT truncated, synced_at FROM season_players WHERE puuid = ?1",
                [puuid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((truncated, synced_at)) = player else {
            return Ok(None);
        };
        let mut st = conn
            .prepare("SELECT state, COUNT(*) FROM season_games WHERE puuid = ?1 GROUP BY state")?;
        let mut progress = SeasonProgress {
            truncated,
            synced_at,
            ..Default::default()
        };
        let rows = st.query_map([puuid], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (state, n) = row?;
            match state {
                PENDING => progress.pending = u32_of(n),
                DONE => progress.imported = u32_of(n),
                _ => progress.unavailable = u32_of(n),
            }
        }
        Ok(Some(progress))
    }

    /// Imported games of `puuid`, of `queue` when given and of Summoner's Rift
    /// otherwise; remakes left out.
    pub fn season_lines(&self, puuid: &str, queue: Option<u32>) -> Result<Vec<GameLine>> {
        let conn = self.read();
        let mut st = conn.prepare(&format!(
            "SELECT champion_id, champion_name, role, win, kills, deaths, assists, cs, duration_s
             FROM season_games
             WHERE puuid = ?1 AND state = 1 AND remake = 0
               AND CASE WHEN ?2 IS NULL THEN queue_id IN ({RIFT_QUEUES}) ELSE queue_id = ?2 END"
        ))?;
        let rows = st.query_map(params![puuid, queue], |r| {
            Ok((
                r.get::<_, Option<String>>(2)?,
                GameLine {
                    champion_id: r.get(0)?,
                    champion_name: r.get(1)?,
                    role: None,
                    win: r.get(3)?,
                    kills: r.get(4)?,
                    deaths: r.get(5)?,
                    assists: r.get(6)?,
                    cs: r.get(7)?,
                    duration_s: r.get(8)?,
                },
            ))
        })?;
        let mut lines = Vec::new();
        for row in rows {
            let (role, mut line) = row?;
            line.role = role.as_deref().map(parse_role).transpose()?;
            lines.push(line);
        }
        Ok(lines)
    }

    /// Counts `puuid` as last asked for at `asked_ms`, if it was later.
    pub fn season_release(&self, puuid: &str, asked_ms: i64) -> Result<()> {
        self.lock().execute(
            "UPDATE season_players SET requested_at = MIN(requested_at, ?2) WHERE puuid = ?1",
            params![puuid, asked_ms],
        )?;
        Ok(())
    }

    /// Stops following `puuid` and drops its games.
    pub fn season_remove(&self, puuid: &str) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        remove(&tx, puuid)?;
        tx.commit()?;
        Ok(())
    }

    /// Removes, with their games, the players not asked since `before_ms`,
    /// and those nobody ever read since `unread_before_ms`.
    pub fn season_drop_unused(&self, before_ms: i64, unread_before_ms: i64) -> Result<usize> {
        const UNUSED: &str = "requested_at < ?1 OR (NOT consulted AND requested_at < ?2)";
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute(
            &format!(
                "DELETE FROM season_games WHERE puuid IN
                   (SELECT puuid FROM season_players WHERE {UNUSED})"
            ),
            params![before_ms, unread_before_ms],
        )?;
        let n = tx.execute(
            &format!("DELETE FROM season_players WHERE {UNUSED}"),
            params![before_ms, unread_before_ms],
        )?;
        tx.commit()?;
        Ok(n)
    }

    /// `forget` as a binary without the season tables does it.
    #[cfg(test)]
    pub(crate) fn forget_without_season(&self, puuid: &str) {
        self.lock()
            .execute("INSERT INTO forgotten_puuids VALUES(?1, 0)", [puuid])
            .unwrap();
    }
}

fn remove(conn: &Connection, puuid: &str) -> Result<()> {
    conn.execute("DELETE FROM season_games WHERE puuid = ?1", [puuid])?;
    conn.execute("DELETE FROM season_players WHERE puuid = ?1", [puuid])?;
    Ok(())
}
