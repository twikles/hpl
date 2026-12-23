//! Ladders (Challenger / Grandmaster / Master) of the two ranked queues.
//!
//! A background task keeps the base up to date, the HTTP side only reads it:
//!
//! * the six apex lists (3 tiers x 2 queues) are re-read when older than
//!   [`LIST_MAX_AGE`]: 6 calls an hour;
//! * Riot IDs are resolved a few at a time ([`NAMES_PER_PASS`] per pass),
//!   best ranks first, Challenger and Grandmaster fully but Master only for
//!   its first [`MASTER_NAMED`] players, and kept [`NAME_TTL`] (about 1 000
//!   calls a week at steady state);
//! * profile icons of the named players, podiums first then down the ranks,
//!   [`ICONS_PER_PASS`] per pass and kept [`ICON_TTL`] (120 calls an hour at
//!   most; 100 players take five passes, 50 minutes).
//!
//! All of it goes through a client of `Background` priority: the limiter
//! keeps 30 % of every window for players and lets them go first. One pass
//! never exceeds [`MAX_CALLS_PER_PASS`] calls.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use hpl_shared::{LadderEntry, LadderQueue, LadderResponse, Role, Tier, ROLES};
use tokio_util::sync::CancellationToken;

use crate::db::{DbError, LadderGames, LadderRow, ProState, Repo};
use crate::player::performance::breakdown;
use crate::player::service::now_ms;
use crate::riot::client::{PlayerApi, RiotError};
use crate::riot::ladder::LadderApi;

pub const QUEUES: [LadderQueue; 2] = [LadderQueue::Solo, LadderQueue::Flex];
pub const APEX: [Tier; 3] = [Tier::Challenger, Tier::Grandmaster, Tier::Master];
/// A list is re-read when older than this (one read an hour).
pub const LIST_MAX_AGE: Duration = Duration::from_secs(55 * 60);
/// Time between two passes of the background task.
pub const PASS_EVERY: Duration = Duration::from_secs(10 * 60);
/// Riot IDs resolved at most per pass.
pub const NAMES_PER_PASS: usize = 20;
pub const NAME_TTL: Duration = Duration::from_secs(7 * 86_400);
/// A name that could not be resolved (404, no name) is asked again after this
/// delay only, so one unresolvable player cannot eat the budget of each pass.
pub const NAME_RETRY: Duration = Duration::from_secs(86_400);
/// Master players that get a name (the best ones).
pub const MASTER_NAMED: usize = 100;
pub const ICON_TTL: Duration = Duration::from_secs(86_400);
pub const PODIUM: usize = 3;
/// Profile icons fetched at most per pass, both queues together.
pub const ICONS_PER_PASS: usize = 20;
/// Stored games of the queue needed before saying anything about a player.
pub const MIN_SEASON_GAMES: usize = 5;
/// Fewer are asked of the apex games, the crawl only seeing a sample of each
/// player's games.
pub const MIN_APEX_GAMES: u32 = 3;
/// Champions shown per player.
const TOP_CHAMPIONS: usize = 4;
/// Calls of one pass at most: 6 lists, the names and the icons.
pub const MAX_CALLS_PER_PASS: usize = 6 + NAMES_PER_PASS + ICONS_PER_PASS;
pub const LIMIT_DEFAULT: usize = 300;
pub const LIMIT_MAX: usize = 300;
/// Largest `offset` accepted (a ladder has about a thousand players).
pub const OFFSET_MAX: usize = 10_000;

#[derive(Debug, thiserror::Error)]
pub enum LadderError {
    #[error(transparent)]
    Riot(#[from] RiotError),
    #[error(transparent)]
    Db(#[from] DbError),
}

fn ms(d: Duration) -> i64 {
    i64::try_from(d.as_millis()).unwrap_or(i64::MAX)
}

/// Whole ranking of a queue: Challenger first, then Grandmaster, then Master;
/// inside a tier by LP, then wins, then puuid (stable).
pub fn rank_rows(mut rows: Vec<LadderRow>) -> Vec<LadderRow> {
    rows.sort_by(|a, b| {
        b.tier
            .cmp(&a.tier)
            .then(b.lp.cmp(&a.lp))
            .then(b.wins.cmp(&a.wins))
            .then(a.puuid.cmp(&b.puuid))
    });
    rows
}

fn stop_pass(e: &RiotError) -> bool {
    matches!(
        e,
        RiotError::Http {
            status: 401 | 403 | 429,
            ..
        }
    )
}

/// Re-reads every list that is due; returns how many were read.
pub async fn refresh_lists<R: LadderApi>(
    riot: &R,
    repo: &Repo,
    now: i64,
) -> Result<usize, LadderError> {
    let mut read = 0;
    for queue in QUEUES {
        for tier in APEX {
            let due = repo
                .ladder_fetched_at(queue, tier)?
                .is_none_or(|at| now - at >= ms(LIST_MAX_AGE));
            if !due {
                continue;
            }
            let list = riot.apex_list(tier, queue).await?;
            if !list.entries.is_empty() && list.entries.iter().all(|e| e.puuid.is_none()) {
                tracing::warn!(
                    "classements : la liste {tier:?} {queue:?} ne contient aucun puuid (format Riot changé ?)"
                );
            }
            let mut seen = HashSet::new();
            let rows: Vec<LadderRow> = list
                .entries
                .into_iter()
                .filter_map(|e| {
                    let puuid = e.puuid.filter(|p| !p.is_empty())?;
                    seen.insert(puuid.clone()).then_some(LadderRow {
                        puuid,
                        tier,
                        lp: e.league_points,
                        wins: e.wins,
                        losses: e.losses,
                    })
                })
                .collect();
            repo.replace_ladder_tier(queue, tier, &rows, now, now - ms(NAME_TTL))?;
            read += 1;
        }
    }
    Ok(read)
}

/// Resolves at most [`NAMES_PER_PASS`] missing or expired Riot IDs, best
/// ranks first; returns how many were stored. A player Riot does not know
/// (404) is skipped and asked again later (the budget bounds the cost).
pub async fn resolve_names<R: LadderApi>(
    riot: &R,
    repo: &Repo,
    now: i64,
) -> Result<usize, LadderError> {
    let mut todo: Vec<String> = Vec::new();
    for queue in QUEUES {
        let names = repo.ladder_names(queue)?;
        let mut master_seen = 0;
        for row in rank_rows(repo.ladder_rows(queue)?) {
            if row.tier == Tier::Master {
                master_seen += 1;
                if master_seen > MASTER_NAMED {
                    break;
                }
            }
            // An empty name is a remembered failure: short TTL.
            let fresh = names.get(&row.puuid).is_some_and(|n| {
                let ttl = if n.game_name.is_empty() {
                    NAME_RETRY
                } else {
                    NAME_TTL
                };
                now - n.resolved_at < ms(ttl)
            });
            if !fresh && !todo.contains(&row.puuid) {
                todo.push(row.puuid);
            }
            if todo.len() >= NAMES_PER_PASS {
                break;
            }
        }
        if todo.len() >= NAMES_PER_PASS {
            break;
        }
    }
    let mut stored = 0;
    for puuid in todo {
        match riot.account_by_puuid(&puuid).await {
            Ok(a) => match (a.game_name, a.tag_line) {
                (Some(name), Some(tag)) if !name.is_empty() => {
                    repo.save_ladder_name(&puuid, &name, &tag, now)?;
                    stored += 1;
                }
                // No name on the account: remember it.
                _ => repo.save_ladder_name(&puuid, "", "", now)?,
            },
            Err(e) if stop_pass(&e) => return Err(e.into()),
            Err(e) => {
                tracing::debug!("classement : nom non résolu : {e}");
                repo.save_ladder_name(&puuid, "", "", now)?;
            }
        }
    }
    Ok(stored)
}

/// Profile icons of at most [`ICONS_PER_PASS`] named players without a recent
/// one: the podiums of both queues first, then down the ranks. A refusal (4xx)
/// is remembered for [`ICON_TTL`] so that it does not eat the budget of each
/// pass; a network or server error is asked again at the next pass.
pub async fn fetch_icons<R: PlayerApi>(
    riot: &R,
    repo: &Repo,
    now: i64,
) -> Result<usize, LadderError> {
    let mut due: Vec<(usize, usize, String)> = Vec::new();
    for (q, queue) in QUEUES.into_iter().enumerate() {
        let names = repo.ladder_names(queue)?;
        for (rank, row) in rank_rows(repo.ladder_rows(queue)?).into_iter().enumerate() {
            let wanted = names.get(&row.puuid).is_some_and(|n| {
                !n.game_name.is_empty() && n.icon_at.is_none_or(|at| now - at >= ms(ICON_TTL))
            });
            if wanted {
                due.push((rank, q, row.puuid));
            }
        }
    }
    due.sort_by_key(|(rank, queue, _)| (*rank, *queue));
    // A player ranked in both queues is asked once.
    let mut seen = HashSet::new();
    due.retain(|(_, _, puuid)| seen.insert(puuid.clone()));
    let mut stored = 0;
    for (_, _, puuid) in due.into_iter().take(ICONS_PER_PASS) {
        match riot.summoner_by_puuid(&puuid).await {
            Ok(s) => {
                repo.save_ladder_icon(&puuid, s.profile_icon_id, now)?;
                stored += 1;
            }
            Err(e) if stop_pass(&e) => return Err(e.into()),
            Err(e) => {
                tracing::debug!("classement : icône non lue : {e}");
                if matches!(
                    e,
                    RiotError::Http {
                        status: 400..=499,
                        ..
                    }
                ) {
                    repo.mark_ladder_icon_tried(&puuid, now)?;
                }
            }
        }
    }
    Ok(stored)
}

/// One pass: lists, then names, then icons.
pub async fn run_pass<R: LadderApi + PlayerApi>(
    riot: &R,
    repo: &Repo,
    now: i64,
) -> Result<(), LadderError> {
    let lists = refresh_lists(riot, repo, now).await?;
    let names = resolve_names(riot, repo, now).await?;
    let icons = fetch_icons(riot, repo, now).await?;
    if lists + names + icons > 0 {
        tracing::info!("classements : {lists} liste(s), {names} nom(s), {icons} icône(s)");
    }
    Ok(())
}

/// Keeps the ladders fresh until `cancel`. `riot` must have background priority.
pub async fn run_ladder_refresher<R: LadderApi + PlayerApi>(
    riot: R,
    repo: Arc<Repo>,
    cancel: CancellationToken,
) {
    loop {
        let pass = tokio::select! {
            _ = cancel.cancelled() => return,
            r = run_pass(&riot, &repo, now_ms()) => r,
        };
        if let Err(e) = pass {
            tracing::warn!("classements : {e}");
        }
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(PASS_EVERY) => {}
        }
    }
}

/// What the stored games say of a ladder player.
#[derive(Default, Clone)]
struct Profile {
    main_role: Option<Role>,
    top_champions: Vec<u32>,
    kda: Option<f32>,
}

fn kda(kills: u32, deaths: u32, assists: u32) -> f32 {
    kills.saturating_add(assists) as f32 / deaths.max(1) as f32
}

/// From the season games of a followed player; `None` with too few of them.
fn from_season(repo: &Repo, queue: LadderQueue, puuid: &str) -> Result<Option<Profile>, DbError> {
    let queue_id = match queue {
        LadderQueue::Solo => 420,
        LadderQueue::Flex => 440,
    };
    let lines = repo.season_lines(puuid, Some(queue_id))?;
    if lines.len() < MIN_SEASON_GAMES {
        return Ok(None);
    }
    let (mut kills, mut deaths, mut assists) = (0u32, 0u32, 0u32);
    for l in &lines {
        kills = kills.saturating_add(l.kills);
        deaths = deaths.saturating_add(l.deaths);
        assists = assists.saturating_add(l.assists);
    }
    let (_, champions, roles) = breakdown(lines.into_iter());
    Ok(Some(Profile {
        main_role: roles.first().map(|r| r.role),
        top_champions: champions
            .iter()
            .take(TOP_CHAMPIONS)
            .map(|c| c.champion_id)
            .collect(),
        kda: Some(kda(kills, deaths, assists)),
    }))
}

/// From one player's apex games, grouped by champion and lane.
fn from_apex(rows: &[LadderGames]) -> Option<Profile> {
    if rows.iter().map(|r| r.games).sum::<u32>() < MIN_APEX_GAMES {
        return None;
    }
    let mut champions: BTreeMap<u32, u32> = BTreeMap::new();
    let mut roles: HashMap<Role, u32> = HashMap::new();
    let (mut k, mut d, mut a, mut known) = (0u32, 0u32, 0u32, 0u32);
    for r in rows {
        *champions.entry(r.champion_id).or_default() += r.games;
        if let Some(role) = r.role.as_deref().and_then(|s| {
            serde_json::from_value::<Role>(serde_json::Value::String(s.to_ascii_lowercase())).ok()
        }) {
            *roles.entry(role).or_default() += r.games;
        }
        (k, d, a) = (
            k.saturating_add(r.kills),
            d.saturating_add(r.deaths),
            a.saturating_add(r.assists),
        );
        known += r.kda_games;
    }
    let mut champions: Vec<(u32, u32)> = champions.into_iter().collect();
    champions.sort_by_key(|(_, games)| std::cmp::Reverse(*games));
    Some(Profile {
        // Ties go to the first lane of the usual order.
        main_role: ROLES
            .into_iter()
            .rev()
            .filter(|r| roles.contains_key(r))
            .max_by_key(|r| roles[r]),
        top_champions: champions
            .iter()
            .take(TOP_CHAMPIONS)
            .map(|(id, _)| *id)
            .collect(),
        kda: (known > 0).then(|| kda(k, d, a)),
    })
}

/// Profiles of the players of a ladder, from stored games only: the season of
/// a followed player, else (solo queue) the apex games of the crawl.
fn profiles(
    repo: &Repo,
    queue: LadderQueue,
    ranked: &[LadderRow],
) -> Result<HashMap<String, Profile>, DbError> {
    let mut apex: HashMap<String, Vec<LadderGames>> = HashMap::new();
    if queue == LadderQueue::Solo {
        for row in repo.ladder_apex_games(queue)? {
            apex.entry(row.puuid.clone()).or_default().push(row);
        }
    }
    let followed = repo.season_puuids()?;
    let mut out = HashMap::new();
    for r in ranked {
        let season = match followed.contains(&r.puuid) {
            true => from_season(repo, queue, &r.puuid)?,
            false => None,
        };
        if let Some(p) = season.or_else(|| apex.get(&r.puuid).and_then(|rows| from_apex(rows))) {
            out.insert(r.puuid.clone(), p);
        }
    }
    Ok(out)
}

/// Reads the ladder of `queue` from the base. `role` (only when some main role
/// is known) and `pro` narrow the players, who keep their official place.
pub fn build_response(
    repo: &Repo,
    queue: LadderQueue,
    region: &str,
    role: Option<Role>,
    pro: bool,
    limit: usize,
    offset: usize,
) -> Result<LadderResponse, DbError> {
    let ranked = rank_rows(repo.ladder_rows(queue)?);
    let names = repo.ladder_names(queue)?;
    let known = profiles(repo, queue, &ranked)?;
    let pros: HashSet<String> = repo
        .pro_accounts()?
        .into_iter()
        .filter(|a| a.state == ProState::Resolved)
        .filter_map(|a| a.puuid)
        .collect();
    let entry = |i: usize, r: &LadderRow| {
        // An empty name is a remembered resolution failure: shown as unknown.
        let name = names.get(&r.puuid).filter(|n| !n.game_name.is_empty());
        let games = r.wins + r.losses;
        let profile = known.get(&r.puuid).cloned().unwrap_or_default();
        LadderEntry {
            rank: u32::try_from(i + 1).unwrap_or(u32::MAX),
            puuid: r.puuid.clone(),
            game_name: name.map(|n| n.game_name.clone()),
            tag_line: name.map(|n| n.tag_line.clone()),
            tier: r.tier,
            lp: r.lp,
            wins: r.wins,
            losses: r.losses,
            games,
            win_rate: if games == 0 {
                0.0
            } else {
                f64::from(r.wins) / f64::from(games)
            },
            profile_icon_id: name.and_then(|n| n.profile_icon_id),
            main_role: profile.main_role,
            top_champions: profile.top_champions,
            kda: profile.kda,
            pro: pros.contains(&r.puuid),
        }
    };
    let role_known = known.values().filter(|p| p.main_role.is_some()).count();
    let role = role.filter(|_| role_known > 0);
    let kept: Vec<(usize, &LadderRow)> = ranked
        .iter()
        .enumerate()
        .filter(|(_, r)| !pro || pros.contains(&r.puuid))
        .filter(|(_, r)| {
            role.is_none_or(|role| known.get(&r.puuid).and_then(|p| p.main_role) == Some(role))
        })
        .collect();
    let podium = kept
        .iter()
        .take(PODIUM)
        .map(|(i, r)| entry(*i, r))
        .collect();
    let entries = kept
        .iter()
        .skip(PODIUM)
        .skip(offset)
        .take(limit)
        .map(|(i, r)| entry(*i, r))
        .collect();
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    Ok(LadderResponse {
        queue,
        region: region.to_string(),
        updated_at: repo.ladder_updated_at(queue)?,
        total: count(ranked.len()),
        podium,
        entries,
        role_filter_available: role_known > 0,
        role_known: count(role_known),
        pro_available: ranked.iter().any(|r| pros.contains(&r.puuid)),
        matched: count(kept.len()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::riot::client::{Account, Summoner};
    use crate::riot::ladder::{LeagueItem, LeagueList};
    use std::future::Future;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Script {
        lists: HashMap<(Tier, LadderQueue), Vec<LeagueItem>>,
        list_err: Option<u16>,
        unknown: HashSet<String>,
        nameless: HashSet<String>,
        calls: Vec<String>,
        summoner_errs: HashMap<String, u16>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Script>>);

    impl Fake {
        fn with<T>(&self, f: impl FnOnce(&mut Script) -> T) -> T {
            f(&mut self.0.lock().unwrap())
        }
        fn calls(&self) -> Vec<String> {
            self.with(|s| s.calls.clone())
        }
    }

    impl LadderApi for Fake {
        fn apex_list(
            &self,
            tier: Tier,
            queue: LadderQueue,
        ) -> impl Future<Output = Result<LeagueList, RiotError>> + Send {
            let r = self.with(|s| {
                s.calls.push(format!("list {tier:?} {queue:?}"));
                match s.list_err {
                    Some(status) => Err(RiotError::Http {
                        status,
                        retry_after: None,
                    }),
                    None => Ok(LeagueList {
                        entries: s.lists.get(&(tier, queue)).cloned().unwrap_or_default(),
                    }),
                }
            });
            async move { r }
        }

        fn account_by_puuid(
            &self,
            puuid: &str,
        ) -> impl Future<Output = Result<Account, RiotError>> + Send {
            let r = self.with(|s| {
                s.calls.push(format!("account {puuid}"));
                if s.unknown.contains(puuid) {
                    Err(RiotError::Http {
                        status: 404,
                        retry_after: None,
                    })
                } else if s.nameless.contains(puuid) {
                    Ok(Account {
                        puuid: puuid.to_string(),
                        game_name: None,
                        tag_line: None,
                    })
                } else {
                    Ok(Account {
                        puuid: puuid.to_string(),
                        game_name: Some(format!("Nom {puuid}")),
                        tag_line: Some("EUW".into()),
                    })
                }
            });
            async move { r }
        }
    }

    impl PlayerApi for Fake {
        async fn account_by_riot_id(&self, _: &str, _: &str) -> Result<Account, RiotError> {
            Err(RiotError::Http {
                status: 404,
                retry_after: None,
            })
        }
        async fn summoner_by_puuid(&self, puuid: &str) -> Result<Summoner, RiotError> {
            let err = self.with(|s| {
                s.calls.push(format!("summoner {puuid}"));
                s.summoner_errs.get(puuid).copied()
            });
            if let Some(status) = err {
                return Err(RiotError::Http {
                    status,
                    retry_after: None,
                });
            }
            Ok(Summoner {
                profile_icon_id: 4321,
                summoner_level: 300,
            })
        }
        async fn ranked_by_puuid(
            &self,
            _: &str,
        ) -> Result<Vec<crate::riot::client::RankedEntryDto>, RiotError> {
            Ok(vec![])
        }
        async fn recent_match_ids(
            &self,
            _: &str,
            _: u32,
            _: u32,
            _: Option<u32>,
        ) -> Result<Vec<String>, RiotError> {
            Ok(vec![])
        }
        async fn match_by_id(&self, _: &str) -> Result<serde_json::Value, RiotError> {
            Ok(serde_json::Value::Null)
        }
    }

    fn item(p: &str, lp: u32, wins: u32, losses: u32) -> LeagueItem {
        LeagueItem {
            puuid: Some(p.into()),
            league_points: lp,
            wins,
            losses,
        }
    }

    fn fixture() -> Fake {
        let f = Fake::default();
        f.with(|s| {
            s.lists.insert(
                (Tier::Challenger, LadderQueue::Solo),
                vec![
                    item("c2", 800, 100, 80),
                    item("c1", 1000, 200, 100),
                    item("dup", 700, 1, 1),
                    item("dup", 5, 1, 1),
                ],
            );
            s.lists.insert(
                (Tier::Grandmaster, LadderQueue::Solo),
                vec![item("g1", 500, 50, 50)],
            );
            s.lists.insert(
                (Tier::Master, LadderQueue::Solo),
                vec![
                    item("m1", 9999, 10, 10),
                    LeagueItem {
                        puuid: None,
                        league_points: 1,
                        wins: 0,
                        losses: 0,
                    },
                ],
            );
        });
        f
    }

    #[tokio::test]
    async fn league_lists_become_a_sorted_ladder_without_blocking_on_names() {
        let repo = Repo::open(":memory:").unwrap();
        let f = fixture();
        assert_eq!(refresh_lists(&f, &repo, 1_000).await.unwrap(), 6);
        // Names not resolved yet: the ladder is served anyway.
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        assert_eq!(r.total, 5); // one duplicate and one entry without puuid dropped
        let order: Vec<&str> = r
            .podium
            .iter()
            .chain(&r.entries)
            .map(|e| e.puuid.as_str())
            .collect();
        // Tier first (Challenger, Grandmaster, Master), then LP.
        assert_eq!(order, ["c1", "c2", "dup", "g1", "m1"]);
        assert_eq!(r.podium.len(), 3);
        assert_eq!(r.entries[0].rank, 4);
        assert!(r.podium[0].game_name.is_none());
        assert!((r.podium[0].win_rate - 200.0 / 300.0).abs() < 1e-9);
        assert_eq!(r.updated_at, Some(1_000));
        assert!(!r.role_filter_available);
        // Paging.
        let p = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 1, 1).unwrap();
        assert_eq!(p.entries.len(), 1);
        assert_eq!(p.entries[0].puuid, "m1");
        // Flex is empty but answers.
        let flex = build_response(&repo, LadderQueue::Flex, "euw1", None, false, 100, 0).unwrap();
        assert_eq!((flex.total, flex.podium.len()), (0, 0));
    }

    #[tokio::test]
    async fn lists_are_read_once_an_hour() {
        let repo = Repo::open(":memory:").unwrap();
        let f = fixture();
        refresh_lists(&f, &repo, 0).await.unwrap();
        assert_eq!(refresh_lists(&f, &repo, 30 * 60_000).await.unwrap(), 0);
        assert_eq!(f.calls().len(), 6);
        assert_eq!(refresh_lists(&f, &repo, 56 * 60_000).await.unwrap(), 6);
        assert_eq!(f.calls().len(), 12);
    }

    #[tokio::test]
    async fn a_failed_list_keeps_the_previous_one() {
        let repo = Repo::open(":memory:").unwrap();
        let f = fixture();
        refresh_lists(&f, &repo, 0).await.unwrap();
        f.with(|s| s.list_err = Some(429));
        assert!(refresh_lists(&f, &repo, 3_600_000).await.is_err());
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        assert_eq!(r.total, 5);
    }

    #[tokio::test]
    async fn names_are_resolved_best_first_within_the_budget() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        // 40 Challengers, 150 Master: the budget is 20 per pass.
        f.with(|s| {
            s.lists.insert(
                (Tier::Challenger, LadderQueue::Solo),
                (0..40)
                    .map(|i| item(&format!("c{i:02}"), 1000 - i, 10, 10))
                    .collect(),
            );
            s.lists.insert(
                (Tier::Master, LadderQueue::Solo),
                (0..150)
                    .map(|i| item(&format!("m{i:03}"), 100 - (i % 100), 10, 10))
                    .collect(),
            );
        });
        refresh_lists(&f, &repo, 0).await.unwrap();
        let before = f.calls().len();
        assert_eq!(resolve_names(&f, &repo, 0).await.unwrap(), NAMES_PER_PASS);
        let accounts: Vec<String> = f.calls()[before..].to_vec();
        assert_eq!(accounts.len(), NAMES_PER_PASS);
        assert_eq!(accounts[0], "account c00");
        assert_eq!(accounts[19], "account c19");
        // Next pass goes on with the next ones; known names are not asked again.
        resolve_names(&f, &repo, 1).await.unwrap();
        assert_eq!(f.calls()[before + NAMES_PER_PASS], "account c20");
        // Once the 40 Challengers are done, Master gets names only up to MASTER_NAMED.
        for t in 2..20 {
            resolve_names(&f, &repo, t).await.unwrap();
        }
        let asked_master = f
            .calls()
            .iter()
            .filter(|c| c.starts_with("account m"))
            .count();
        assert_eq!(asked_master, MASTER_NAMED);
        // Names show in the ladder.
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 300, 0).unwrap();
        assert_eq!(r.podium[0].game_name.as_deref(), Some("Nom c00"));
        // Expired names are asked again after a week.
        let n = f.calls().len();
        resolve_names(&f, &repo, 8 * 86_400_000).await.unwrap();
        assert_eq!(f.calls().len() - n, NAMES_PER_PASS);
    }

    #[tokio::test]
    async fn unknown_players_are_skipped_and_do_not_stop_the_pass() {
        let repo = Repo::open(":memory:").unwrap();
        let f = fixture();
        f.with(|s| {
            s.unknown.insert("c1".into());
        });
        refresh_lists(&f, &repo, 0).await.unwrap();
        assert_eq!(resolve_names(&f, &repo, 0).await.unwrap(), 4);
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        assert!(r.podium[0].game_name.is_none());
        assert!(r.podium[1].game_name.is_some());
        // The failure is remembered: not asked again before NAME_RETRY, then retried.
        let n = f.calls().iter().filter(|c| *c == "account c1").count();
        resolve_names(&f, &repo, 60_000).await.unwrap();
        resolve_names(&f, &repo, 23 * 3_600_000).await.unwrap();
        assert_eq!(f.calls().iter().filter(|c| *c == "account c1").count(), n);
        resolve_names(&f, &repo, 25 * 3_600_000).await.unwrap();
        assert_eq!(
            f.calls().iter().filter(|c| *c == "account c1").count(),
            n + 1
        );
        // An account without a name is remembered the same way.
        f.with(|s| {
            s.unknown.clear();
            s.nameless.insert("g1".into());
        });
        let t = 40 * 3_600_000;
        resolve_names(&f, &repo, t).await.unwrap();
        let g = f.calls().iter().filter(|c| *c == "account g1").count();
        resolve_names(&f, &repo, t + 60_000).await.unwrap();
        assert_eq!(f.calls().iter().filter(|c| *c == "account g1").count(), g);
    }

    #[test]
    fn season_games_already_stored_give_role_champions_and_kda() {
        let repo = Repo::open(":memory:").unwrap();
        let row = |puuid: &str, lp| LadderRow {
            puuid: puuid.into(),
            tier: Tier::Challenger,
            lp,
            wins: 10,
            losses: 10,
        };
        repo.replace_ladder_tier(
            LadderQueue::Solo,
            Tier::Challenger,
            &[row("known", 900), row("few", 800)],
            0,
            0,
        )
        .unwrap();
        let body = include_str!("../tests/fixtures/match_full.json");
        let base = crate::player::parse::parse_match(&serde_json::from_str(body).unwrap()).unwrap();
        for (puuid, games) in [("known", MIN_SEASON_GAMES), ("few", MIN_SEASON_GAMES - 1)] {
            repo.season_follow(
                puuid,
                crate::db::FollowRules {
                    now_ms: 0,
                    season_start_s: 0,
                    max_players: 10,
                    stale_before_ms: 0,
                    unread_before_ms: 0,
                    resync_before_ms: 0,
                    may_create: true,
                },
            )
            .unwrap();
            for n in 0..games {
                let mut m = base.clone();
                m.match_id = format!("EUW1_{puuid}_{n}");
                m.queue_id = 420;
                m.remake = false;
                m.participants.truncate(1);
                let p = &mut m.participants[0];
                p.puuid = puuid.into();
                p.role = Some(Role::Mid);
                p.champion_id = 103;
                (p.kills, p.deaths, p.assists) = (4, 2, 2);
                repo.season_fill(&m).unwrap();
            }
        }
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        let known = &r.podium[0];
        assert_eq!(known.main_role, Some(Role::Mid));
        assert_eq!(known.top_champions, [103]);
        assert_eq!(known.kda, Some(3.0));
        // Too few games to say anything; the other queue has none at all.
        let few = &r.podium[1];
        assert_eq!((few.main_role, few.kda), (None, None));
        assert!(few.top_champions.is_empty());
        // The filter is offered, and says for how many players the lane is known.
        assert!(r.role_filter_available);
        assert_eq!(r.role_known, 1);
    }

    #[tokio::test]
    async fn a_whole_pass_stays_within_its_call_budget_and_fills_icons() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        f.with(|s| {
            for (tier, n) in [
                (Tier::Challenger, 300u32),
                (Tier::Grandmaster, 700),
                (Tier::Master, 500),
            ] {
                for q in QUEUES {
                    s.lists.insert(
                        (tier, q),
                        (0..n)
                            .map(|i| item(&format!("{tier:?}-{q:?}-{i}"), 2000 - i, 10, 10))
                            .collect(),
                    );
                }
            }
        });
        // First pass: lists + names; icons need a name, so the podium of the
        // first pass already has them (names come best first).
        run_pass(&f, &repo, 0).await.unwrap();
        assert!(f.calls().len() <= MAX_CALLS_PER_PASS, "{}", f.calls().len());
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        assert_eq!(r.podium[0].profile_icon_id, Some(4321));
        // A later pass goes on down the ranks: nobody is asked twice in a day.
        run_pass(&f, &repo, 60_000).await.unwrap();
        let asked = summoners(&f);
        let distinct: HashSet<&String> = asked.iter().collect();
        assert_eq!(distinct.len(), asked.len());
        assert!(asked.len() <= 2 * ICONS_PER_PASS);
    }

    /// `n` named Challengers in each queue, lists just read.
    fn named(repo: &Repo, n: u32) {
        for q in QUEUES {
            let rows: Vec<LadderRow> = (0..n)
                .map(|i| LadderRow {
                    puuid: format!("{q:?}-{i:02}"),
                    tier: Tier::Challenger,
                    lp: 2000 - i,
                    wins: 10,
                    losses: 10,
                })
                .collect();
            repo.replace_ladder_tier(q, Tier::Challenger, &rows, 0, 0)
                .unwrap();
            for r in &rows {
                repo.save_ladder_name(&r.puuid, "Nom", "EUW", 0).unwrap();
            }
        }
    }

    fn summoners(f: &Fake) -> Vec<String> {
        f.calls()
            .iter()
            .filter_map(|c| c.strip_prefix("summoner ").map(str::to_string))
            .collect()
    }

    #[tokio::test]
    async fn icons_go_past_the_podium_in_rank_order_within_the_budget() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        named(&repo, 30);
        fetch_icons(&f, &repo, 0).await.unwrap();
        let asked = summoners(&f);
        assert_eq!(asked.len(), ICONS_PER_PASS);
        // Both podiums first, then rank by rank.
        assert_eq!(
            asked[..8],
            [
                "Solo-00", "Flex-00", "Solo-01", "Flex-01", "Solo-02", "Flex-02", "Solo-03",
                "Flex-03"
            ]
        );
        let r = build_response(&repo, LadderQueue::Solo, "euw1", None, false, 100, 0).unwrap();
        assert_eq!(r.entries[0].rank, 4);
        assert_eq!(r.entries[0].profile_icon_id, Some(4321));
        // The next pass goes on where the budget stopped.
        fetch_icons(&f, &repo, 60_000).await.unwrap();
        assert_eq!(summoners(&f)[ICONS_PER_PASS], "Solo-10");
    }

    #[tokio::test]
    async fn a_failed_icon_waits_a_day_and_a_429_stops_the_pass() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        named(&repo, 2);
        f.with(|s| {
            s.summoner_errs.insert("Solo-00".into(), 404);
        });
        assert_eq!(fetch_icons(&f, &repo, 0).await.unwrap(), 3);
        fetch_icons(&f, &repo, 3_600_000).await.unwrap();
        assert_eq!(summoners(&f).len(), 4, "not asked again within a day");
        f.with(|s| {
            s.summoner_errs.insert("Flex-00".into(), 429);
        });
        let before = summoners(&f).len();
        assert!(fetch_icons(&f, &repo, 25 * 3_600_000).await.is_err());
        assert_eq!(summoners(&f)[before..], ["Solo-00", "Flex-00"]);
    }

    #[tokio::test]
    async fn a_server_error_is_not_remembered() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        named(&repo, 1);
        f.with(|s| {
            s.summoner_errs.insert("Solo-00".into(), 503);
            s.summoner_errs.insert("Flex-00".into(), 400);
        });
        fetch_icons(&f, &repo, 0).await.unwrap();
        f.with(|s| s.summoner_errs.clear());
        fetch_icons(&f, &repo, 60_000).await.unwrap();
        // The 503 is asked again at once, the refusal (400) waits a day.
        assert_eq!(summoners(&f), ["Solo-00", "Flex-00", "Solo-00"]);
    }

    #[tokio::test]
    async fn a_forgotten_player_is_never_asked_for_an_icon() {
        let repo = Repo::open(":memory:").unwrap();
        let f = Fake::default();
        named(&repo, 2);
        repo.forget_puuid("Solo-00").unwrap();
        fetch_icons(&f, &repo, 0).await.unwrap();
        // Even when the public list brings the player back.
        refresh_lists(&fixture_with("Solo-00"), &repo, 3_600_000)
            .await
            .unwrap();
        fetch_icons(&f, &repo, 3_600_000).await.unwrap();
        assert!(!summoners(&f).contains(&"Solo-00".to_string()));
    }

    fn fixture_with(puuid: &str) -> Fake {
        let f = Fake::default();
        f.with(|s| {
            s.lists.insert(
                (Tier::Challenger, LadderQueue::Solo),
                vec![item(puuid, 3000, 10, 10)],
            );
        });
        f
    }
}
