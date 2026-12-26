use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hpl_shared::{Role, SeasonImportState};
use serde_json::{json, Value};

use super::*;
use crate::db::Repo;
use crate::riot::client::{RiotError, SeasonApi};

const START: i64 = 1_767_830_400;
/// A "now" well after the season start, in ms.
const NOW: i64 = (START + 100 * 86_400) * 1000;

#[derive(Default)]
struct Fake {
    /// Ids of each player, newest first.
    ids: Mutex<HashMap<String, Vec<String>>>,
    /// `(puuid, start_time, start)` of every id-list call.
    lists: Mutex<Vec<(String, i64, u32)>>,
    fetched: Mutex<Vec<String>>,
    /// Status answered instead, per match id or puuid.
    errors: Mutex<HashMap<String, u16>>,
}

impl Fake {
    fn set_ids(&self, puuid: &str, newest: u32, count: u32) {
        let ids = (0..count).map(|i| format!("EUW1_{}", newest - i)).collect();
        self.ids.lock().unwrap().insert(puuid.to_string(), ids);
    }
    fn fail(&self, key: &str, status: u16) {
        self.errors.lock().unwrap().insert(key.to_string(), status);
    }
    fn error(&self, key: &str) -> Result<(), RiotError> {
        match self.errors.lock().unwrap().get(key) {
            Some(&status) => Err(RiotError::Http {
                status,
                retry_after: (status == 429).then(|| Duration::from_secs(7)),
            }),
            None => Ok(()),
        }
    }
    fn calls(&self) -> usize {
        self.lists.lock().unwrap().len() + self.fetched.lock().unwrap().len()
    }
}

/// A match where `p` plays champion 103 mid and `q` plays 64 jungle.
fn body(id: &str) -> Value {
    let player = |puuid: &str, champ: u32, name: &str, pos: &str, win: bool| {
        json!({"puuid": puuid, "championId": champ, "championName": name,
               "teamPosition": pos, "win": win, "kills": 4, "deaths": 2, "assists": 6,
               "totalMinionsKilled": 150, "neutralMinionsKilled": 30})
    };
    json!({"metadata": {"matchId": id},
           "info": {"queueId": 420, "gameCreation": (START + 10) * 1000,
                    "gameDuration": 1800, "gameEndTimestamp": 1,
                    "participants": [player("p", 103, "Ahri", "MIDDLE", true),
                                     player("q", 64, "LeeSin", "JUNGLE", false)]}})
}

impl SeasonApi for Fake {
    async fn season_match_ids(
        &self,
        puuid: &str,
        start_time_s: i64,
        start: u32,
        count: u32,
    ) -> Result<Vec<String>, RiotError> {
        self.lists
            .lock()
            .unwrap()
            .push((puuid.to_string(), start_time_s, start));
        self.error(puuid)?;
        let ids = self.ids.lock().unwrap();
        Ok(ids
            .get(puuid)
            .into_iter()
            .flatten()
            .skip(start as usize)
            .take(count as usize)
            .cloned()
            .collect())
    }
    async fn season_match(&self, id: &str) -> Result<Value, RiotError> {
        self.fetched.lock().unwrap().push(id.to_string());
        self.error(id)?;
        Ok(body(id))
    }
}

fn settings(max_players: u32, max_games: u32) -> SeasonSettings {
    SeasonSettings {
        start_s: START,
        next_s: None,
        max_players,
        max_games,
    }
}

fn season(repo: &Arc<Repo>) -> Arc<Season> {
    Arc::new(Season::new(repo.clone(), settings(10, 2000)))
}

fn repo() -> Arc<Repo> {
    Arc::new(Repo::open(":memory:").unwrap())
}

/// Runs steps at `now` until there is nothing left to do (bounded).
async fn drain(fake: &Fake, s: &Arc<Season>, now: i64) {
    for _ in 0..10_000 {
        match step(fake, s, now).await.unwrap() {
            Step::Worked => {}
            Step::Idle => return,
            Step::Backoff(d) => panic!("backoff {d:?}"),
        }
    }
    panic!("the importer never went idle");
}

#[tokio::test]
async fn imports_the_whole_season_across_pages() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 230);
    assert_eq!(
        s.request("p", NOW).unwrap().state,
        SeasonImportState::Listing
    );
    drain(&fake, &s, NOW).await;
    assert_eq!(
        *fake.lists.lock().unwrap(),
        [
            ("p".into(), START, 0),
            ("p".into(), START, 100),
            ("p".into(), START, 200)
        ]
    );
    assert_eq!(fake.fetched.lock().unwrap().len(), 230);
    let p = s.status("p").unwrap();
    assert_eq!(p.state, SeasonImportState::Complete);
    assert_eq!((p.total, p.imported, p.pending), (230, 230, 0));
    assert_eq!(p.season_start, START * 1000);
    assert_eq!(p.synced_at, Some(NOW));

    let stats = s.stats("p", None).unwrap();
    assert_eq!((stats.games, stats.wins, stats.losses), (230, 230, 0));
    assert_eq!((stats.kills, stats.deaths, stats.assists), (920, 460, 1380));
    assert_eq!(stats.kda, 5.0);
    assert_eq!(stats.champions.len(), 1);
    assert_eq!(stats.champions[0].champion_name, "Ahri");
    assert_eq!(stats.champions[0].cs_per_min, 6.0);
    assert_eq!(stats.roles[0].role, Role::Mid);
    assert_eq!(s.stats("p", Some(440)).unwrap().games, 0);
}

#[tokio::test]
async fn a_restart_resumes_without_downloading_twice() {
    let (fake, repo) = (Fake::default(), repo());
    fake.set_ids("p", 1000, 150);
    let first = season(&repo);
    first.request("p", NOW).unwrap();
    // One listing page, then a few matches, then the server stops.
    for _ in 0..5 {
        step(&fake, &first, NOW).await.unwrap();
    }
    drop(first);
    let second = season(&repo);
    second.align(NOW).unwrap();
    drain(&fake, &second, NOW).await;
    let lists = fake.lists.lock().unwrap().clone();
    assert_eq!(lists.len(), 2, "{lists:?}");
    let mut fetched = fake.fetched.lock().unwrap().clone();
    assert_eq!(fetched.len(), 150);
    fetched.sort();
    fetched.dedup();
    assert_eq!(fetched.len(), 150);
}

#[tokio::test]
async fn new_games_are_picked_up_and_nothing_else_is_downloaded() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 3);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    assert_eq!(fake.calls(), 4);

    // Too soon: no Riot call at all.
    let soon = NOW + 60_000;
    s.request("p", soon).unwrap();
    drain(&fake, &s, soon).await;
    assert_eq!(fake.calls(), 4);

    fake.set_ids("p", 1002, 5);
    let later = NOW + SYNC_EVERY.as_millis() as i64;
    drain(&fake, &s, later).await;
    let lists = fake.lists.lock().unwrap().clone();
    // Only the ids since the last pass (one day of margin) are asked again.
    assert_eq!(lists[1], ("p".into(), NOW / 1000 - 86_400, 0));
    assert_eq!(
        fake.fetched.lock().unwrap()[3..],
        ["EUW1_1002", "EUW1_1001"]
    );
    assert_eq!(s.status("p").unwrap().imported, 5);
}

#[tokio::test]
async fn a_request_after_a_while_refreshes_before_the_periodic_pass() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 1);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    let later = NOW + SYNC_MIN.as_millis() as i64;
    s.request("p", later).unwrap();
    drain(&fake, &s, later).await;
    assert_eq!(fake.lists.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn stored_summaries_and_shared_games_cost_no_call() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    let known = crate::player::parse::parse_match(&body("EUW1_1000")).unwrap();
    repo.put_match_summary(&known).unwrap();
    fake.set_ids("p", 1000, 2);
    fake.set_ids("q", 1000, 2);
    s.request("p", NOW).unwrap();
    s.request("q", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    // Only EUW1_999 is downloaded, once for both players.
    assert_eq!(*fake.fetched.lock().unwrap(), ["EUW1_999"]);
    let q = s.stats("q", None).unwrap();
    assert_eq!((q.games, q.wins, q.champions[0].champion_id), (2, 0, 64));
    // The import does not fill the 3 KB summary store.
    assert!(repo.match_summary("EUW1_999").unwrap().is_none());
}

#[tokio::test]
async fn players_and_games_are_capped() {
    let (fake, repo) = (Fake::default(), repo());
    let s = Arc::new(Season::new(repo.clone(), settings(1, 120)));
    fake.set_ids("p", 1000, 450);
    s.request("p", NOW).unwrap();
    assert_eq!(s.request("q", NOW).unwrap().state, SeasonImportState::Full);
    drain(&fake, &s, NOW).await;
    assert_eq!(
        fake.lists.lock().unwrap().len(),
        2,
        "no page beyond the cap"
    );
    let p = s.status("p").unwrap();
    assert_eq!((p.total, p.imported, p.truncated), (120, 120, true));
    // The newest games are the ones kept.
    assert!(fake
        .fetched
        .lock()
        .unwrap()
        .contains(&"EUW1_881".to_string()));
    assert!(!fake
        .fetched
        .lock()
        .unwrap()
        .contains(&"EUW1_880".to_string()));
    // A player nobody asked for in a long time gives the slot back.
    let later = NOW + STALE_AFTER.as_millis() as i64 + 1;
    assert_eq!(
        s.request("q", later).unwrap().state,
        SeasonImportState::Listing
    );
    assert_eq!(
        s.status("p").unwrap().state,
        SeasonImportState::NotRequested
    );
}

#[tokio::test]
async fn nobody_is_followed_without_asking_and_zero_players_disables() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    assert_eq!(
        s.status("p").unwrap().state,
        SeasonImportState::NotRequested
    );
    assert_eq!(s.stats("p", None).unwrap().games, 0);
    assert_eq!(step(&fake, &s, NOW).await.unwrap(), Step::Idle);
    let off = Season::new(repo.clone(), settings(0, 2000));
    assert_eq!(
        off.request("p", NOW).unwrap().state,
        SeasonImportState::Disabled
    );
    assert_eq!(fake.calls(), 0);
}

#[tokio::test]
async fn an_idle_player_stops_being_synced() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 1);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    let later = NOW + STALE_AFTER.as_millis() as i64 + 1;
    drain(&fake, &s, later).await;
    assert_eq!(fake.calls(), 2);
}

#[tokio::test]
async fn riot_errors_back_off_and_bad_matches_are_given_up() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 3);
    s.request("p", NOW).unwrap();
    fake.fail("p", 429);
    assert_eq!(
        step(&fake, &s, NOW).await.unwrap(),
        Step::Backoff(Duration::from_secs(7))
    );
    fake.fail("p", 403);
    assert_eq!(
        step(&fake, &s, NOW).await.unwrap(),
        Step::Backoff(AUTH_BACKOFF)
    );
    fake.errors.lock().unwrap().clear();
    fake.fail("EUW1_1000", 404);
    fake.fail("EUW1_999", 400);
    let mut backoffs = 0;
    for _ in 0..50 {
        match step(&fake, &s, NOW).await.unwrap() {
            Step::Idle => break,
            Step::Backoff(_) => backoffs += 1,
            Step::Worked => {}
        }
    }
    // The broken match is tried MAX_ATTEMPTS times, then left aside.
    assert_eq!(backoffs, MAX_ATTEMPTS);
    let p = s.status("p").unwrap();
    assert_eq!(p.state, SeasonImportState::Complete);
    assert_eq!((p.total, p.imported, p.unavailable), (3, 1, 2));
}

#[tokio::test]
async fn an_unknown_puuid_frees_its_slot() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    s.request("p", NOW).unwrap();
    fake.fail("p", 400);
    drain(&fake, &s, NOW).await;
    assert_eq!(
        s.status("p").unwrap().state,
        SeasonImportState::NotRequested
    );
}

#[tokio::test]
async fn a_new_season_drops_the_old_games() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    let next = Season::new(
        repo.clone(),
        SeasonSettings {
            start_s: START + 200 * 86_400,
            ..settings(10, 2000)
        },
    );
    next.align(NOW).unwrap();
    let p = next.status("p").unwrap();
    assert_eq!((p.state, p.total), (SeasonImportState::Listing, 0));
}

#[tokio::test]
async fn a_season_announced_in_advance_starts_on_its_day() {
    let (fake, repo) = (Fake::default(), repo());
    let next_s = NOW / 1000 + 86_400;
    let settings = SeasonSettings {
        next_s: Some(next_s),
        ..settings(10, 2000)
    };
    let s = Arc::new(Season::new(repo, settings));
    fake.set_ids("p", 1000, 2);
    s.align(NOW).unwrap();
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    let p = s.status("p").unwrap();
    assert_eq!((p.season_start, p.total), (START * 1000, 2));
    s.align(next_s * 1000).unwrap();
    let p = s.status("p").unwrap();
    assert_eq!((p.season_start, p.total), (next_s * 1000, 0));
}

#[tokio::test]
async fn a_forgotten_player_is_erased_and_stays_out() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    repo.forget_puuid("p").unwrap();
    assert_eq!(s.stats("p", None).unwrap().games, 0);
    assert_eq!(
        s.request("p", NOW).unwrap().state,
        SeasonImportState::NotRequested
    );
}

#[tokio::test(start_paused = true)]
async fn the_task_imports_and_stops_on_cancel() {
    let (fake, repo) = (Arc::new(Fake::default()), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    let cancel = tokio_util::sync::CancellationToken::new();
    let task = tokio::spawn(run_importer(fake.clone(), s.clone(), cancel.clone()));
    s.request("p", crate::player::service::now_ms()).unwrap();
    for _ in 0..100 {
        if fake.calls() >= 3 {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert_eq!(fake.calls(), 3);
    cancel.cancel();
    task.await.unwrap();
}

impl SeasonApi for Arc<Fake> {
    async fn season_match_ids(
        &self,
        puuid: &str,
        start_time_s: i64,
        start: u32,
        count: u32,
    ) -> Result<Vec<String>, RiotError> {
        self.as_ref()
            .season_match_ids(puuid, start_time_s, start, count)
            .await
    }
    async fn season_match(&self, id: &str) -> Result<Value, RiotError> {
        self.as_ref().season_match(id).await
    }
}

#[tokio::test]
async fn a_friend_listed_later_does_not_download_the_shared_games_again() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    s.request("q", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    assert_eq!(fake.fetched.lock().unwrap().len(), 2);
    fake.set_ids("q", 1000, 2);
    let later = NOW + SYNC_EVERY.as_millis() as i64;
    drain(&fake, &s, later).await;
    assert_eq!(fake.fetched.lock().unwrap().len(), 2);
    assert_eq!(s.stats("q", None).unwrap().games, 2);
}

#[tokio::test]
async fn many_new_games_at_the_cap_keep_the_newest() {
    let (fake, repo) = (Fake::default(), repo());
    let s = Arc::new(Season::new(repo.clone(), settings(10, 150)));
    fake.set_ids("p", 1000, 150);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    // 130 games played while the server was away: more than one page.
    fake.set_ids("p", 1130, 280);
    let later = NOW + SYNC_EVERY.as_millis() as i64;
    drain(&fake, &s, later).await;
    let fetched = fake.fetched.lock().unwrap().clone();
    assert_eq!(fetched.len(), 280);
    assert!(fetched.contains(&"EUW1_1001".to_string()));
    assert_eq!(s.status("p").unwrap().total, 150);
}

/// Steps until idle, counting the back-offs (bounded).
async fn backoffs(fake: &Fake, s: &Arc<Season>, now: i64) -> Vec<Duration> {
    let mut out = Vec::new();
    for _ in 0..100 {
        match step(fake, s, now).await.unwrap() {
            Step::Idle => return out,
            Step::Backoff(d) => out.push(d),
            Step::Worked => {}
        }
    }
    panic!("the importer never went idle");
}

fn ms(d: Duration) -> i64 {
    d.as_millis() as i64
}

#[tokio::test]
async fn a_riot_outage_loses_no_match_and_a_refused_one_blocks_nothing() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    step(&fake, &s, NOW).await.unwrap(); // the list
    fake.fail("EUW1_1000", 503);
    fake.fail("EUW1_999", 503);
    let paused = backoffs(&fake, &s, NOW).await;
    assert_eq!(paused.len(), 2 * MAX_ATTEMPTS as usize);
    assert_eq!(s.status("p").unwrap().pending, 2);
    // Back up, except one match Riot refuses: the other one still comes.
    fake.errors.lock().unwrap().clear();
    fake.fail("EUW1_1000", 400);
    let later = NOW + ms(SET_ASIDE_FOR);
    backoffs(&fake, &s, later).await;
    let p = s.status("p").unwrap();
    assert_eq!((p.imported, p.unavailable, p.pending), (1, 1, 0));
}

#[tokio::test]
async fn a_match_whose_call_keeps_failing_is_set_aside_and_the_others_move_on() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 3);
    s.request("p", NOW).unwrap();
    step(&fake, &s, NOW).await.unwrap(); // the list
    fake.fail("EUW1_1000", 403);
    let paused = backoffs(&fake, &s, NOW).await;
    let p = s.status("p").unwrap();
    assert_eq!((p.imported, p.pending, p.unavailable), (2, 1, 0));
    assert_eq!(paused.len(), MAX_ATTEMPTS as usize);
    // One refused match is no reason to stop everything for long.
    assert!(paused.iter().all(|d| *d < AUTH_BACKOFF), "{paused:?}");
    // Tried again much later, not lost.
    fake.errors.lock().unwrap().clear();
    let later = NOW + ms(SET_ASIDE_FOR);
    backoffs(&fake, &s, later).await;
    assert_eq!(s.status("p").unwrap().imported, 3);
}

#[tokio::test]
async fn failure_after_failure_slows_the_importer_down() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    step(&fake, &s, NOW).await.unwrap(); // the list
    fake.fail("EUW1_1000", 401);
    fake.fail("EUW1_999", 401);
    let paused = backoffs(&fake, &s, NOW).await;
    assert!(paused[0] < AUTH_BACKOFF, "{paused:?}");
    assert_eq!(*paused.last().unwrap(), AUTH_BACKOFF, "{paused:?}");
}

#[tokio::test]
async fn an_unreadable_body_ends_up_unavailable_without_stopping_the_rest() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    let server = MockServer::start().await;
    let get = |p: &str, r: ResponseTemplate| {
        Mock::given(method("GET"))
            .and(path(p.to_string()))
            .respond_with(r)
    };
    get(
        "/lol/match/v5/matches/by-puuid/p/ids",
        ResponseTemplate::new(200).set_body_json(["EUW1_2", "EUW1_1"]),
    )
    .mount(&server)
    .await;
    get(
        "/lol/match/v5/matches/EUW1_2",
        ResponseTemplate::new(200).set_body_string("not json"),
    )
    .mount(&server)
    .await;
    get(
        "/lol/match/v5/matches/EUW1_1",
        ResponseTemplate::new(200).set_body_json(body("EUW1_1")),
    )
    .mount(&server)
    .await;
    let env = HashMap::from([("RIOT_API_KEY".to_string(), "k".to_string())]);
    let cfg = crate::config::Config::from_env_map(&env).unwrap();
    let limiter = Arc::new(crate::riot::rate_limiter::RateLimiter::new(vec![
        crate::config::Limit {
            count: 1000,
            seconds: 1,
        },
    ]));
    let riot =
        crate::riot::client::RiotClient::new(&cfg, limiter).with_bases(server.uri(), server.uri());
    let repo = repo();
    let s = season(&repo);
    s.request("p", NOW).unwrap();
    for _ in 0..20 {
        if step(&riot, &s, NOW).await.unwrap() == Step::Idle {
            break;
        }
    }
    let p = s.status("p").unwrap();
    assert_eq!((p.imported, p.unavailable, p.pending), (1, 1, 0));
}

#[tokio::test]
async fn a_player_never_read_gives_the_slot_back_after_a_day() {
    let (fake, repo) = (Fake::default(), repo());
    let s = Arc::new(Season::new(repo.clone(), settings(1, 2000)));
    fake.set_ids("p", 1000, 1);
    s.request("p", NOW).unwrap();
    let later = NOW + ms(UNREAD_AFTER) + 1;
    drain(&fake, &s, later).await;
    assert_eq!(fake.calls(), 0, "nobody read it: no quota spent");
    assert_eq!(
        s.request("q", later).unwrap().state,
        SeasonImportState::Listing
    );
}

#[tokio::test]
async fn reading_does_not_keep_a_slot_only_asking_does() {
    let repo = repo();
    let s = Season::new(repo.clone(), settings(1, 2000));
    s.request("p", NOW).unwrap();
    s.stats("p", None).unwrap();
    // Read: kept past the first day.
    let day = NOW + ms(UNREAD_AFTER) + 1;
    assert_eq!(s.request("q", day).unwrap().state, SeasonImportState::Full);
    let month = NOW + ms(STALE_AFTER) + 1;
    s.stats("p", None).unwrap();
    s.status("p").unwrap();
    assert_eq!(
        s.request("q", month).unwrap().state,
        SeasonImportState::Listing
    );
}

#[tokio::test]
async fn unsubscribing_frees_the_slot_and_drops_the_games_a_week_later() {
    let (fake, repo) = (Fake::default(), repo());
    let s = Arc::new(Season::new(repo.clone(), settings(1, 2000)));
    fake.set_ids("p", 1000, 2);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    s.stats("p", None).unwrap();
    let clean = |now: i64| {
        let (old, unread) = (before(now, DROP_AFTER), before(now, UNREAD_AFTER));
        repo.season_drop_unused(old, unread).unwrap()
    };
    let games = |s: &Season| s.stats("p", None).unwrap().games;
    let p = s.unsubscribe("p", NOW).unwrap();
    assert_eq!(p.state, SeasonImportState::NotRequested);

    // Nothing more is spent on it, but whoever still uses it loses nothing.
    let calls = fake.calls();
    let later = NOW + ms(SYNC_EVERY) + 1;
    drain(&fake, &s, later).await;
    assert_eq!(fake.calls(), calls);
    assert_eq!((clean(later), games(&s)), (0, 2));
    s.request("p", later).unwrap();
    assert_eq!((clean(later + ms(RELEASED_FOR) + 1), games(&s)), (0, 2));

    // Given up for good.
    s.unsubscribe("p", later).unwrap();
    assert_eq!(clean(later + ms(RELEASED_FOR) - 1), 0);
    assert_eq!(clean(later + ms(RELEASED_FOR) + 1), 1);
    assert_eq!(games(&s), 0);

    // Its place can be taken without waiting.
    s.request("p", later).unwrap();
    s.unsubscribe("p", later).unwrap();
    assert_eq!(
        s.request("q", later).unwrap().state,
        SeasonImportState::Listing
    );
    assert!(repo.season_progress("p").unwrap().is_none());
    // Unknown players are no error.
    s.unsubscribe("zz", later).unwrap();
}

#[tokio::test]
async fn new_players_are_limited_per_window() {
    let repo = repo();
    let s = Season::new(repo.clone(), settings(100, 2000));
    for i in 0..NEW_PER_WINDOW {
        let p = format!("p{i}");
        assert_eq!(
            s.request(&p, NOW).unwrap().state,
            SeasonImportState::Listing
        );
    }
    assert_eq!(
        s.request("q", NOW).unwrap().state,
        SeasonImportState::Throttled
    );
    // Unsubscribing does not give a new request back.
    s.unsubscribe("p1", NOW).unwrap();
    assert_eq!(
        s.request("q", NOW).unwrap().state,
        SeasonImportState::Throttled
    );
    // Asking again for one counted in this window is not a new player.
    assert_eq!(
        s.request("p1", NOW).unwrap().state,
        SeasonImportState::Listing
    );
    // Followed players are not new.
    assert_eq!(
        s.request("p0", NOW).unwrap().state,
        SeasonImportState::Listing
    );
    let later = NOW + ms(NEW_WINDOW);
    assert_eq!(
        s.request("q", later).unwrap().state,
        SeasonImportState::Listing
    );
}

#[tokio::test(start_paused = true)]
async fn a_disabled_import_still_deletes_what_is_unused() {
    let (fake, repo) = (Arc::new(Fake::default()), repo());
    season(&repo).request("p", 0).unwrap();
    let off = Arc::new(Season::new(repo.clone(), settings(0, 2000)));
    let cancel = tokio_util::sync::CancellationToken::new();
    let task = tokio::spawn(run_importer(fake.clone(), off, cancel.clone()));
    for _ in 0..100 {
        if repo.season_progress("p").unwrap().is_none() {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert!(repo.season_progress("p").unwrap().is_none());
    assert_eq!(fake.calls(), 0);
    cancel.cancel();
    task.await.unwrap();
}

#[tokio::test]
async fn without_a_filter_only_summoners_rift_queues_are_counted() {
    let repo = repo();
    let s = season(&repo);
    s.request("p", NOW).unwrap();
    let queues = [400, 420, 430, 440, 490, 450, 700, 900, 1700];
    for (i, queue) in queues.into_iter().enumerate() {
        let id = format!("EUW1_{}", 100 + i);
        let mut b = body(&id);
        b["info"]["queueId"] = json!(queue);
        repo.season_queue("p", std::slice::from_ref(&id), 100)
            .unwrap();
        repo.season_fill(&crate::player::parse::parse_match(&b).unwrap())
            .unwrap();
    }
    assert_eq!(s.stats("p", None).unwrap().games, 5);
    assert_eq!(s.stats("p", Some(450)).unwrap().games, 1);
    // Every game is imported whatever its queue.
    assert_eq!(s.status("p").unwrap().imported, 9);
}

/// The previous binary (rollback) knows nothing of the season tables.
#[tokio::test]
async fn rows_of_a_player_forgotten_meanwhile_go_at_startup() {
    let (fake, repo) = (Fake::default(), repo());
    let s = season(&repo);
    fake.set_ids("p", 1000, 1);
    s.request("p", NOW).unwrap();
    drain(&fake, &s, NOW).await;
    repo.forget_without_season("p");
    s.align(NOW).unwrap();
    assert!(repo.season_progress("p").unwrap().is_none());
}

#[tokio::test]
async fn server_errors_never_give_a_match_up() {
    for status in [500, 502, 503, 504] {
        let (fake, repo) = (Fake::default(), repo());
        let s = season(&repo);
        fake.set_ids("p", 1000, 1);
        s.request("p", NOW).unwrap();
        step(&fake, &s, NOW).await.unwrap(); // the list
        fake.fail("EUW1_1000", status);
        backoffs(&fake, &s, NOW).await;
        let later = NOW + ms(SET_ASIDE_FOR);
        backoffs(&fake, &s, later).await;
        let p = s.status("p").unwrap();
        assert_eq!((p.pending, p.unavailable), (1, 0), "{status}");
    }
}

#[tokio::test]
async fn friends_are_not_locked_out_by_the_new_player_limit() {
    let repo = repo();
    let s = Season::new(repo.clone(), settings(100, 2000));
    for i in 0..40 {
        let p = format!("p{i}");
        // Asked several times over: counted once.
        for _ in 0..3 {
            assert_eq!(
                s.request(&p, NOW).unwrap().state,
                SeasonImportState::Listing
            );
        }
    }
    assert_eq!(
        s.request("q", NOW).unwrap().state,
        SeasonImportState::Throttled
    );
}
