//! Season import: every game of the followed players since the season start,
//! downloaded in the background, then the new ones as they are played.
//!
//! The Riot client given to [`run_importer`] must keep the default
//! [`Bulk`](crate::riot::rate_limiter::Priority) priority: the shared limiter
//! then lets every player request go first, never gives background work
//! (crawler included) more than 70 % of a window, and leaves two thirds of it
//! to the crawler while both run. One request at a time.
//! Cost per player: one id-list call per 100 games plus one call per game not
//! already stored, then one call per [`SYNC_EVERY`] while nothing is new.

use std::collections::VecDeque;
use std::error::Error as _;
use std::sync::atomic::{AtomicI64, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hpl_shared::{SeasonImport, SeasonImportState, SeasonStats};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

use crate::db::{DbError, FollowRules, JobTimes, Repo, SeasonJob, SeasonSlot};
use crate::live::players::CallBudget;
use crate::player::parse::parse_match;
use crate::player::performance::breakdown;
use crate::player::service::now_ms;
use crate::riot::client::{RiotError, SeasonApi};

#[cfg(test)]
mod tests;

/// Ids per list call (the match-v5 maximum).
pub const PAGE: u32 = 100;
/// A followed player's new games are looked for this often.
pub const SYNC_EVERY: Duration = Duration::from_secs(30 * 60);
/// A new request looks for new games at once if the last look is older.
pub const SYNC_MIN: Duration = Duration::from_secs(2 * 60);
/// Not requested (reading does not count) for this long: no longer synced,
/// and its slot can be taken.
pub const STALE_AFTER: Duration = Duration::from_secs(30 * 86_400);
/// Asked for but never read: given this long only.
pub const UNREAD_AFTER: Duration = Duration::from_secs(86_400);
/// Distinct new players accepted per [`NEW_WINDOW`], all callers together:
/// room for a group of friends (the default maximum of followed players).
pub const NEW_PER_WINDOW: usize = 40;
pub const NEW_WINDOW: Duration = Duration::from_secs(3600);
/// A match that failed [`MAX_ATTEMPTS`] times for a reason that may pass is
/// tried again after this long.
pub const SET_ASIDE_FOR: Duration = Duration::from_secs(6 * 3600);
/// Failures in a row after which the full back-off applies.
const FAILURE_STREAK: u32 = 3;
/// Not requested for this long: its games are deleted.
pub const DROP_AFTER: Duration = Duration::from_secs(180 * 86_400);
/// Given up by a caller: deleted after this long, unless someone asks again.
/// Any key holder can name any player, so nothing is deleted at once.
pub const RELEASED_FOR: Duration = Duration::from_secs(7 * 86_400);
/// Refusals of one match (not an outage) before it is left aside.
pub const MAX_ATTEMPTS: u32 = 3;
/// Overlap between two passes (games in progress during the previous one).
const SYNC_MARGIN_S: i64 = 86_400;
/// Pause after a refused key (401/403).
pub const AUTH_BACKOFF: Duration = Duration::from_secs(10 * 60);
const ERROR_BACKOFF: Duration = Duration::from_secs(30);
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(10);
/// How often an idle importer looks for work (a request wakes it at once).
const IDLE_POLL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeasonSettings {
    /// Season start, epoch seconds.
    pub start_s: i64,
    /// Start of the season after it, when announced.
    pub next_s: Option<i64>,
    /// Followed players at once; 0 turns the import off.
    pub max_players: u32,
    /// Games kept per player.
    pub max_games: u32,
}

/// What one [`step`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Idle,
    Worked,
    Backoff(Duration),
}

/// What the routes and the importer share. The methods are synchronous
/// (SQLite): call them inside `spawn_blocking`.
pub struct Season {
    repo: Arc<Repo>,
    settings: SeasonSettings,
    /// Start of the season being followed.
    start_s: AtomicI64,
    wake: Notify,
    /// The latest new players accepted, and when (ms).
    created: Mutex<VecDeque<(String, i64)>>,
    /// Failed downloads since the last successful Riot call.
    failures: AtomicU32,
}

fn before(now_ms: i64, d: Duration) -> i64 {
    now_ms.saturating_sub(i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

impl Season {
    pub fn new(repo: Arc<Repo>, settings: SeasonSettings) -> Self {
        Self {
            repo,
            settings,
            start_s: AtomicI64::new(settings.start_s),
            wake: Notify::new(),
            created: Mutex::new(VecDeque::new()),
            failures: AtomicU32::new(0),
        }
    }

    /// Start of the season that `now_ms` falls in.
    fn due(&self, now_ms: i64) -> i64 {
        let next = self.settings.next_s.filter(|s| *s <= now_ms / 1000);
        next.unwrap_or(self.settings.start_s)
    }

    /// Applies the season of `now_ms` to what is already stored.
    pub fn align(&self, now_ms: i64) -> Result<(), DbError> {
        let start = self.due(now_ms);
        self.repo.season_align(start)?;
        self.start_s.store(start, Ordering::Relaxed);
        Ok(())
    }

    /// Asks for `puuid`'s season to be imported and kept up to date.
    pub fn request(&self, puuid: &str, now_ms: i64) -> Result<SeasonImport, DbError> {
        self.request_within(puuid, now_ms, None)
    }

    /// Same for a keyless caller, with `daily` the new players all of them may
    /// still add: they also leave a quarter of the places to key holders.
    pub fn request_within(
        &self,
        puuid: &str,
        now_ms: i64,
        daily: Option<&CallBudget>,
    ) -> Result<SeasonImport, DbError> {
        if self.settings.max_players == 0 {
            return Ok(self.not_followed(SeasonImportState::Disabled));
        }
        let window_start = before(now_ms, NEW_WINDOW);
        let slot = {
            let mut created = self.created.lock().unwrap_or_else(|e| e.into_inner());
            created.retain(|(_, at)| *at > window_start);
            // One already counted is not new, even if unsubscribed meanwhile.
            let counted = created.iter().any(|(p, _)| p == puuid);
            let slot = self.repo.season_follow(
                puuid,
                FollowRules {
                    now_ms,
                    season_start_s: self.start_s.load(Ordering::Relaxed),
                    max_players: match daily {
                        Some(_) => self.settings.max_players - self.settings.max_players / 4,
                        None => self.settings.max_players,
                    },
                    stale_before_ms: before(now_ms, STALE_AFTER),
                    unread_before_ms: before(now_ms, UNREAD_AFTER),
                    resync_before_ms: before(now_ms, SYNC_MIN) + 1,
                    may_create: counted
                        || (created.len() < NEW_PER_WINDOW && !daily.is_some_and(CallBudget::full)),
                },
            )?;
            if slot == SeasonSlot::Created && !counted {
                created.push_back((puuid.to_string(), now_ms));
                if let Some(d) = daily {
                    d.try_spend();
                }
            }
            slot
        };
        match slot {
            SeasonSlot::Followed | SeasonSlot::Created => {
                self.wake.notify_one();
                self.progress(puuid)
            }
            SeasonSlot::Full => Ok(self.not_followed(SeasonImportState::Full)),
            SeasonSlot::Throttled => Ok(self.not_followed(SeasonImportState::Throttled)),
            SeasonSlot::Forgotten => Ok(self.not_followed(SeasonImportState::NotRequested)),
        }
    }

    /// Stops following `puuid`: no more calls, its place can be taken, and its
    /// games go after [`RELEASED_FOR`] if nobody asks for them again.
    pub fn unsubscribe(&self, puuid: &str, now_ms: i64) -> Result<SeasonImport, DbError> {
        self.repo
            .season_release(puuid, before(now_ms, DROP_AFTER - RELEASED_FOR))?;
        Ok(self.not_followed(if self.settings.max_players == 0 {
            SeasonImportState::Disabled
        } else {
            SeasonImportState::NotRequested
        }))
    }

    fn not_followed(&self, state: SeasonImportState) -> SeasonImport {
        SeasonImport {
            state,
            season_start: self.start_s.load(Ordering::Relaxed).saturating_mul(1000),
            ..Default::default()
        }
    }

    /// Progress of the import, as read by a caller.
    pub fn status(&self, puuid: &str) -> Result<SeasonImport, DbError> {
        if self.settings.max_players == 0 {
            return Ok(self.not_followed(SeasonImportState::Disabled));
        }
        self.repo.season_consulted(puuid)?;
        self.progress(puuid)
    }

    fn progress(&self, puuid: &str) -> Result<SeasonImport, DbError> {
        let Some(p) = self.repo.season_progress(puuid)? else {
            return Ok(self.not_followed(SeasonImportState::NotRequested));
        };
        let state = if p.synced_at.is_none() {
            SeasonImportState::Listing
        } else if p.pending > 0 {
            SeasonImportState::Importing
        } else {
            SeasonImportState::Complete
        };
        Ok(SeasonImport {
            total: p
                .imported
                .saturating_add(p.pending)
                .saturating_add(p.unavailable),
            imported: p.imported,
            pending: p.pending,
            unavailable: p.unavailable,
            truncated: p.truncated,
            synced_at: p.synced_at,
            ..self.not_followed(state)
        })
    }

    /// Champions, roles, record and KDA over the games imported so far.
    pub fn stats(&self, puuid: &str, queue: Option<u32>) -> Result<SeasonStats, DbError> {
        let import = self.status(puuid)?;
        let lines = self.repo.season_lines(puuid, queue)?;
        let (mut wins, mut kills, mut deaths, mut assists) = (0u32, 0u32, 0u32, 0u32);
        for l in &lines {
            wins += u32::from(l.win);
            kills = kills.saturating_add(l.kills);
            deaths = deaths.saturating_add(l.deaths);
            assists = assists.saturating_add(l.assists);
        }
        let (games, champions, roles) = breakdown(lines.into_iter());
        Ok(SeasonStats {
            puuid: puuid.to_string(),
            queue,
            import,
            games,
            wins,
            losses: games - wins,
            kills,
            deaths,
            assists,
            kda: kills.saturating_add(assists) as f32 / deaths.max(1) as f32,
            champions,
            roles,
        })
    }
}

/// Runs a synchronous access off the async workers.
async fn blocking<T, F>(season: &Arc<Season>, f: F) -> Result<T, DbError>
where
    T: Send + 'static,
    F: FnOnce(&Season) -> Result<T, DbError> + Send + 'static,
{
    let season = season.clone();
    match tokio::task::spawn_blocking(move || f(&season)).await {
        Ok(r) => r,
        // Only a panic ends a blocking task early: let it reach the caller.
        Err(e) => std::panic::resume_unwind(e.into_panic()),
    }
}

/// True when Riot answered and it is this match it cannot serve: not the key,
/// not the quota, not a server error (5xx) or the network.
fn refused(e: &RiotError) -> bool {
    match e {
        RiotError::Http { status, .. } => !matches!(status, 401 | 403 | 429 | 500..=599),
        // A body that is not JSON.
        RiotError::Net(e) => e.source().is_some_and(|s| s.is::<serde_json::Error>()),
    }
}

fn backoff(e: &RiotError) -> Duration {
    match e {
        RiotError::Http {
            status: 429,
            retry_after,
        } => retry_after.unwrap_or(RATE_LIMIT_BACKOFF),
        RiotError::Http {
            status: 401 | 403, ..
        } => AUTH_BACKOFF,
        _ => ERROR_BACKOFF,
    }
}

/// Does one unit of work: one id-list page, or one match.
pub async fn step<R: SeasonApi>(
    riot: &R,
    season: &Arc<Season>,
    now_ms: i64,
) -> Result<Step, DbError> {
    let job = blocking(season, move |s| {
        s.repo.season_next_job(JobTimes {
            now_ms,
            now_s: now_ms / 1000,
            stale_before_ms: before(now_ms, STALE_AFTER),
            unread_before_ms: before(now_ms, UNREAD_AFTER),
            resync_before_ms: before(now_ms, SYNC_EVERY),
        })
    })
    .await?;
    match job {
        None => Ok(Step::Idle),
        Some(SeasonJob::List {
            puuid,
            since,
            offset,
        }) => list(riot, season, puuid, since, offset, now_ms).await,
        Some(SeasonJob::Fetch { puuid, match_id }) => {
            fetch(riot, season, puuid, match_id, now_ms).await
        }
    }
}

async fn list<R: SeasonApi>(
    riot: &R,
    season: &Arc<Season>,
    puuid: String,
    since: i64,
    offset: u32,
    now_ms: i64,
) -> Result<Step, DbError> {
    let ids = match riot.season_match_ids(&puuid, since, offset, PAGE).await {
        Ok(ids) => ids,
        // Not a puuid Riot knows: give the slot back.
        Err(RiotError::Http {
            status: 400 | 404, ..
        }) => {
            blocking(season, move |s| s.repo.season_remove(&puuid)).await?;
            return Ok(Step::Worked);
        }
        Err(e) => {
            tracing::debug!("saison, liste des parties : {}", crate::error_chain(&e));
            return Ok(Step::Backoff(backoff(&e)));
        }
    };
    season.failures.store(0, Ordering::Relaxed);
    blocking(season, move |s| {
        let past_cap = s.repo.season_queue(&puuid, &ids, s.settings.max_games)?;
        if past_cap || ids.len() < PAGE as usize {
            s.repo.season_list_done(&puuid, now_ms, SYNC_MARGIN_S)
        } else {
            s.repo.season_list_advance(&puuid, offset + PAGE)
        }
    })
    .await?;
    Ok(Step::Worked)
}

async fn fetch<R: SeasonApi>(
    riot: &R,
    season: &Arc<Season>,
    puuid: String,
    match_id: String,
    now_ms: i64,
) -> Result<Step, DbError> {
    // A summary the history already stored costs no call.
    let id = match_id.clone();
    let stored = blocking(season, move |s| s.repo.match_summary(&id)).await?;
    let summary = match stored {
        Some(m) => Some(m),
        None => match riot.season_match(&match_id).await {
            Ok(body) => {
                season.failures.store(0, Ordering::Relaxed);
                parse_match(&body)
            }
            Err(RiotError::Http { status: 404, .. }) => None,
            Err(e) => return failed(season, puuid, match_id, &e, now_ms).await,
        },
    };
    blocking(season, move |s| {
        if let Some(m) = summary.filter(|m| m.match_id == match_id) {
            s.repo.season_fill(&m)?;
        }
        // Still pending: unreadable, gone, or the player is not in it.
        s.repo.season_give_up(&puuid, &match_id)
    })
    .await?;
    Ok(Step::Worked)
}

/// A download that failed. The match goes behind the others; after
/// [`MAX_ATTEMPTS`] it is given up if Riot refuses it, set aside otherwise.
async fn failed(
    season: &Arc<Season>,
    puuid: String,
    match_id: String,
    e: &RiotError,
    now_ms: i64,
) -> Result<Step, DbError> {
    tracing::debug!("saison, partie {match_id} : {}", crate::error_chain(e));
    let quota = matches!(e, RiotError::Http { status: 429, .. });
    let streak = season.failures.fetch_add(1, Ordering::Relaxed) + 1;
    if !quota {
        let refused = refused(e);
        let until = now_ms.saturating_add(SET_ASIDE_FOR.as_millis() as i64);
        blocking(season, move |s| {
            if s.repo.season_attempt(&puuid, &match_id)? < MAX_ATTEMPTS {
                Ok(())
            } else if refused {
                s.repo.season_give_up(&puuid, &match_id)
            } else {
                s.repo.season_set_aside(&puuid, &match_id, until)
            }
        })
        .await?;
    }
    Ok(Step::Backoff(if quota || streak >= FAILURE_STREAK {
        backoff(e)
    } else {
        ERROR_BACKOFF
    }))
}

/// Imports until `cancel`; drops the unused players once a day, also when the
/// import is off. `riot` must use bulk priority.
pub async fn run_importer<R: SeasonApi>(riot: R, season: Arc<Season>, cancel: CancellationToken) {
    let enabled = season.settings.max_players > 0;
    let mut aligned = None;
    let mut cleaned: Option<tokio::time::Instant> = None;
    loop {
        // At startup, then on the day of a season announced in advance.
        let now = now_ms();
        if aligned != Some(season.due(now)) {
            match blocking(&season, move |s| s.align(now)).await {
                Ok(()) => aligned = Some(season.due(now)),
                Err(e) => tracing::warn!("saison : {e}"),
            }
        }
        if cleaned.is_none_or(|t| t.elapsed() >= Duration::from_secs(86_400)) {
            let now = now_ms();
            let (old, unread) = (before(now, DROP_AFTER), before(now, UNREAD_AFTER));
            if let Err(e) = blocking(&season, move |s| s.repo.season_drop_unused(old, unread)).await
            {
                tracing::warn!("saison, nettoyage : {e}");
            }
            cleaned = Some(tokio::time::Instant::now());
        }
        let done = if enabled {
            tokio::select! {
                _ = cancel.cancelled() => return,
                r = step(&riot, &season, now_ms()) => r,
            }
        } else {
            Ok(Step::Idle)
        };
        let pause = match done {
            Ok(Step::Worked) => continue,
            Ok(Step::Idle) => None,
            Ok(Step::Backoff(d)) => Some(d),
            Err(e) => {
                tracing::warn!("saison : {e}");
                Some(ERROR_BACKOFF)
            }
        };
        tokio::select! {
            _ = cancel.cancelled() => return,
            // A request wakes an idle importer, not one that is backing off.
            _ = season.wake.notified(), if pause.is_none() => {}
            _ = tokio::time::sleep(pause.unwrap_or(IDLE_POLL)) => {}
        }
    }
}
