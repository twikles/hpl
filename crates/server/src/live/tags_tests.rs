use std::sync::atomic::{AtomicU16, Ordering};

use serde_json::json;

use super::*;
use crate::riot::client::{
    Account, CurrentGameDto, CurrentParticipantDto, MasteryDto, RankedEntryDto, Summoner,
};

const NOW: i64 = 2_000_000_000_000;
const HOUR: i64 = 3_600_000;

/// What one stored game says about player `p1`, on blue side.
#[derive(Clone, Copy)]
struct G {
    champion: u32,
    win: bool,
    role: &'static str,
    /// Kills and assists of the player: 4 and 6.
    team_kills: u32,
    cs: u32,
    vision: u32,
    turrets: u32,
    first_blood: bool,
    duration_s: u32,
    hours_ago: i64,
    remake: bool,
    /// Body read with the detailed figures.
    full: bool,
}

/// An unremarkable game: nothing below any threshold.
fn plain(i: usize) -> G {
    G {
        champion: 1000 + i as u32,
        win: i.is_multiple_of(2),
        role: "MIDDLE",
        team_kills: 16,
        cs: 180,
        vision: 24,
        turrets: 0,
        first_blood: false,
        duration_s: 1700,
        hours_ago: 30 + 30 * i as i64,
        remake: false,
        full: true,
    }
}

fn summary(id: &str, g: G) -> MatchSummary {
    let mut me = json!({"puuid": "p1", "championId": g.champion, "teamId": 100, "win": g.win,
        "teamPosition": g.role, "kills": 4, "deaths": 4, "assists": 6,
        "totalMinionsKilled": g.cs, "visionScore": g.vision, "turretKills": g.turrets,
        "firstBloodKill": g.first_blood, "gameEndedInEarlySurrender": g.remake});
    if g.full {
        me["spell1Casts"] = json!(1);
    }
    let mate = json!({"puuid": "p2", "teamId": 100, "win": g.win, "kills": g.team_kills - 4});
    parse_match(
        &json!({"metadata": {"matchId": id}, "info": {"queueId": 420,
        "gameCreation": NOW - g.hours_ago * HOUR, "gameDuration": g.duration_s,
        "gameEndTimestamp": 1, "participants": [me, mate]}}),
    )
    .unwrap()
}

fn games(n: usize, edit: impl Fn(usize, &mut G)) -> Vec<MatchSummary> {
    (0..n)
        .map(|i| {
            let mut g = plain(i);
            edit(i, &mut g);
            summary(&format!("M{i}"), g)
        })
        .collect()
}

fn found(
    history: &[MatchSummary],
    champion: u32,
    mastery: Option<u64>,
) -> Vec<(TagKind, f32, u32)> {
    history_tags("p1", champion, mastery, history, NOW)
        .into_iter()
        .map(|t| (t.kind, t.value, t.games))
        .collect()
}

#[test]
fn an_unremarkable_history_gives_no_tag() {
    let h = games(12, |_, _| {});
    assert_eq!(found(&h, 1000, None), []);
}

#[test]
fn at_home_takes_half_of_at_least_five_games() {
    let h = games(10, |i, g| {
        if i % 2 == 0 {
            g.champion = 7;
            g.win = i % 4 == 0;
        }
    });
    assert_eq!(found(&h, 7, None), [(TagKind::AtHome, 5.0, 10)]);
    let four = games(10, |i, g| {
        if i < 4 {
            g.champion = 7;
        }
    });
    assert_eq!(found(&four, 7, None), []);
    let short = games(4, |_, g| g.champion = 7);
    assert_eq!(found(&short, 7, None), []);
}

#[test]
fn tourist_needs_a_known_low_mastery_and_at_most_one_game() {
    let h = games(16, |_, _| {});
    assert_eq!(found(&h, 7, Some(5_000)), [(TagKind::Tourist, 0.0, 16)]);
    let once = games(16, |i, g| {
        if i == 3 {
            g.champion = 7;
        }
    });
    assert_eq!(found(&once, 7, Some(5_000)), [(TagKind::Tourist, 1.0, 16)]);
    let twice = games(16, |i, g| {
        if i == 3 || i == 9 {
            g.champion = 7;
        }
    });
    assert_eq!(found(&twice, 7, Some(5_000)), []);
    // Unknown mastery says nothing.
    assert_eq!(found(&h, 7, None), []);
    assert_eq!(found(&h, 7, Some(TOURIST_MASTERY)), []);
    assert_eq!(found(&games(14, |_, _| {}), 7, Some(0)), []);
}

#[test]
fn a_streak_is_four_games_in_a_row_from_the_newest_remakes_aside() {
    let win = games(8, |i, g| {
        g.win = i != 5;
        g.remake = i == 2;
    });
    assert_eq!(found(&win, 1000, None), [(TagKind::OnFire, 4.0, 7)]);
    let loss = games(8, |i, g| g.win = i >= 4);
    assert_eq!(found(&loss, 1000, None), [(TagKind::Tilt, 4.0, 8)]);
    let three = games(8, |i, g| g.win = i != 3);
    assert_eq!(found(&three, 1000, None), []);
}

#[test]
fn more_than_eight_games_in_a_day_is_insomniac() {
    let nine = games(12, |i, g| {
        if i < 9 {
            g.hours_ago = i as i64;
        }
    });
    assert_eq!(found(&nine, 1000, None), [(TagKind::Insomniac, 9.0, 12)]);
    let eight = games(12, |i, g| {
        if i < 8 {
            g.hours_ago = i as i64;
        }
    });
    assert_eq!(found(&eight, 1000, None), []);
}

#[test]
fn averages_are_compared_to_their_thresholds() {
    let h = games(10, |i, g| g.first_blood = i < 4);
    assert_eq!(found(&h, 1000, None), [(TagKind::FirstBlood, 40.0, 10)]);
    // 10 of 12 team kills.
    let h = games(6, |_, g| g.team_kills = 12);
    assert_eq!(found(&h, 1000, None), [(TagKind::TeamPlayer, 83.0, 6)]);
    let h = games(6, |_, g| g.team_kills = 34);
    assert_eq!(found(&h, 1000, None), [(TagKind::Loner, 29.0, 6)]);
    // 240 in 1700 s is 8.5 a minute.
    let h = games(6, |_, g| g.cs = 240);
    assert_eq!(found(&h, 1000, None), [(TagKind::Reaper, 8.5, 6)]);
    let h = games(6, |i, g| g.turrets = 1 + (i % 2) as u32);
    assert_eq!(found(&h, 1000, None), [(TagKind::Demolisher, 1.5, 6)]);
}

#[test]
fn vision_depends_on_the_role_and_needs_a_detailed_body() {
    let h = games(6, |_, g| g.vision = 8);
    assert_eq!(found(&h, 1000, None), [(TagKind::InTheDark, 0.3, 6)]);
    let support = games(6, |_, g| {
        g.role = "UTILITY";
        g.vision = 34;
        g.cs = 30;
    });
    assert_eq!(found(&support, 1000, None), [(TagKind::InTheDark, 1.2, 6)]);
    let old = games(6, |_, g| {
        g.vision = 0;
        g.full = false;
    });
    assert_eq!(found(&old, 1000, None), []);
}

#[test]
fn marathoner_and_sprinter_win_long_or_short_games() {
    // Four of the five games of that length won, newest lost.
    let wins = |i: usize| i != 0 && i < 5 || i == 6 || i == 8;
    let h = games(10, |i, g| {
        g.duration_s = if i < 5 { 2000 } else { 1700 };
        g.win = wins(i);
        g.cs = 200;
    });
    assert_eq!(found(&h, 1000, None), [(TagKind::Marathoner, 80.0, 5)]);
    let h = games(10, |i, g| {
        g.duration_s = if i < 5 { 1400 } else { 1700 };
        g.win = wins(i);
        g.cs = 140;
    });
    assert_eq!(found(&h, 1000, None), [(TagKind::Sprinter, 80.0, 5)]);
}

fn met_of(together: u32, together_wins: u32, games: u32, wins: u32) -> Vec<(TagKind, f32, u32)> {
    met_tags(&MetPlayer {
        puuid: "p".into(),
        games,
        wins,
        together,
        together_wins,
        last_at: 1,
    })
    .into_iter()
    .map(|t| (t.kind, t.value, t.games))
    .collect()
}

#[test]
fn met_tags_need_five_games_of_the_same_kind() {
    assert_eq!(met_of(6, 4, 6, 4), [(TagKind::OldFriend, 4.0, 6)]);
    assert_eq!(met_of(6, 3, 6, 3), []);
    assert_eq!(met_of(4, 4, 4, 4), []);
    // Five games against them, three of them won: they beat the player twice.
    assert_eq!(met_of(0, 0, 5, 3), [(TagKind::Revenge, 2.0, 5)]);
    assert_eq!(met_of(0, 0, 5, 5), []);
    assert_eq!(met_of(0, 0, 4, 0), []);
}

#[test]
fn only_the_three_most_telling_are_shown() {
    let kinds: Vec<_> = strongest(
        [
            TagKind::Sprinter,
            TagKind::AtHome,
            TagKind::OnFire,
            TagKind::Revenge,
        ]
        .map(|k| tag(k, 1.0, 5))
        .to_vec(),
    )
    .iter()
    .map(|t| t.kind)
    .collect();
    assert_eq!(kinds, [TagKind::OnFire, TagKind::Revenge, TagKind::AtHome]);
}

// --- Service ---------------------------------------------------------------

/// `p0` (the viewed player) and `p1` are visible, `p2` hides their name, one
/// bot. Everyone has the games `G0`.. ; `p1` lost them all.
#[derive(Default)]
struct Fake {
    queue: u32,
    map: u32,
    games: usize,
    calls: Mutex<Vec<String>>,
    /// Status answered to every match request.
    refuse: AtomicU16,
    /// A game Riot no longer has.
    gone: Option<&'static str>,
}

impl Fake {
    fn ranked(games: usize) -> Fake {
        Fake {
            queue: 420,
            map: 11,
            games,
            ..Fake::default()
        }
    }
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

fn http(status: u16) -> RiotError {
    RiotError::Http {
        status,
        retry_after: None,
    }
}

impl LiveApi for Arc<Fake> {
    async fn current_game(&self, _: &str) -> Result<CurrentGameDto, RiotError> {
        let participants = (0..3)
            .map(|i| CurrentParticipantDto {
                champion_id: 1,
                team_id: if i == 1 { 200 } else { 100 },
                puuid: Some(format!("p{i}")),
                riot_id: (i != 2).then(|| format!("Joueur{i}#EUW")),
                ..Default::default()
            })
            .chain([CurrentParticipantDto {
                bot: true,
                champion_id: 2,
                team_id: 200,
                ..Default::default()
            }])
            .collect();
        Ok(CurrentGameDto {
            game_id: 7,
            game_queue_config_id: self.queue,
            map_id: self.map,
            participants,
            ..Default::default()
        })
    }
    async fn mastery_of(&self, _: &str, _: u32) -> Result<MasteryDto, RiotError> {
        Err(http(404))
    }
    async fn ranked_ids_since(&self, puuid: &str, _: i64) -> Result<Vec<String>, RiotError> {
        self.calls.lock().unwrap().push(format!("list {puuid}"));
        Ok((0..self.games).map(|i| format!("G{i}")).collect())
    }
}

impl PlayerApi for Arc<Fake> {
    async fn account_by_riot_id(&self, _: &str, _: &str) -> Result<Account, RiotError> {
        Err(http(404))
    }
    async fn summoner_by_puuid(&self, _: &str) -> Result<Summoner, RiotError> {
        Err(http(404))
    }
    async fn ranked_by_puuid(&self, _: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
        Err(http(404))
    }
    async fn recent_match_ids(
        &self,
        _: &str,
        _: u32,
        _: u32,
        _: Option<u32>,
    ) -> Result<Vec<String>, RiotError> {
        Err(http(404))
    }
    async fn match_by_id(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        self.calls.lock().unwrap().push(id.to_string());
        let refuse = self.refuse.load(Ordering::Relaxed);
        if refuse != 0 {
            return Err(http(refuse));
        }
        if self.gone == Some(id) {
            return Err(http(404));
        }
        let participants: Vec<_> = (0..3)
            .map(|i| {
                json!({"puuid": format!("p{i}"), "win": i != 1,
                    "teamId": if i == 1 { 200 } else { 100 }, "championId": 1})
            })
            .collect();
        let n: i64 = id[1..].parse().unwrap();
        Ok(json!({"metadata": {"matchId": id}, "info": {"queueId": 420,
            "gameCreation": now_s() * 1000 - (n + 2) * 30 * HOUR, "gameDuration": 1700,
            "gameEndTimestamp": 2, "participants": participants}}))
    }
}

struct Rig {
    svc: LiveService<Arc<Fake>>,
    fake: Arc<Fake>,
    fill: TagFill,
    repo: Arc<Repo>,
    _dir: tempfile::TempDir,
}

fn rig(fake: Fake) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let repo = Arc::new(Repo::open(dir.path().join("t.db").to_str().unwrap()).unwrap());
    let fake = Arc::new(fake);
    let svc = LiveService::new(fake.clone()).with_repo(repo.clone());
    let fill = svc.tag_fill().unwrap();
    Rig {
        svc,
        fake,
        fill,
        repo,
        _dir: dir,
    }
}

async fn drain(r: &mut Rig) {
    // Far more steps than needed.
    for _ in 0..500 {
        if !r.fill.step(&r.fake).await.unwrap() {
            return;
        }
    }
    panic!("the filling never ends");
}

#[tokio::test]
async fn missing_histories_are_filled_in_the_background_then_tagged() {
    let mut r = rig(Fake::ranked(6));
    let first = r.svc.tags("p0").await.unwrap();
    assert_eq!((first.game_id, first.partial), (7, true));
    assert!(first
        .players
        .iter()
        .all(|p| p.tags.is_empty() && p.games == 0));
    // The request itself asks Riot for no history.
    assert!(r.fake.calls().is_empty());

    drain(&mut r).await;
    // Hidden players and bots are never looked up; a shared game is paid once.
    let calls = r.fake.calls();
    assert_eq!(&calls[..2], ["list p0", "list p1"]);
    assert_eq!(&calls[2..], ["G0", "G1", "G2", "G3", "G4", "G5"]);

    let done = r.svc.tags("p0").await.unwrap();
    assert!(!done.partial);
    let ids: Vec<_> = done.players.iter().map(|p| p.puuid.as_str()).collect();
    assert_eq!(ids, ["p0", "p1"]);
    let kinds = |i: usize| {
        done.players[i]
            .tags
            .iter()
            .map(|t| t.kind)
            .collect::<Vec<_>>()
    };
    // Himself: no « déjà croisé ». p1 was beaten six times: no revenge.
    assert_eq!(kinds(0), [TagKind::OnFire, TagKind::AtHome]);
    assert_eq!(kinds(1), [TagKind::Tilt, TagKind::AtHome]);
    assert_eq!((done.players[0].wins, done.players[0].games), (6, 6));
    assert_eq!(done.players[1].form, [false; 6]);
    // Read again: nothing more to ask.
    drain(&mut r).await;
    assert_eq!(r.fake.calls().len(), 8);
}

#[tokio::test]
async fn a_game_that_cannot_be_read_ends_the_history_there() {
    let mut r = rig(Fake {
        gone: Some("G3"),
        ..Fake::ranked(8)
    });
    r.svc.tags("p0").await.unwrap();
    drain(&mut r).await;
    // Nothing is read past the hole: a streak across it would be made up.
    assert!(!r.fake.calls().iter().any(|c| c == "G4"));
    let done = r.svc.tags("p0").await.unwrap();
    assert!(!done.partial);
    assert!(done
        .players
        .iter()
        .all(|p| p.tags.is_empty() && p.games == 3));
}

#[tokio::test]
async fn a_passing_failure_does_not_give_the_game_up() {
    let mut r = rig(Fake::ranked(6));
    r.svc.tags("p0").await.unwrap();
    assert!(r.fill.step(&r.fake).await.unwrap());
    assert!(r.fill.step(&r.fake).await.unwrap());
    r.fake.refuse.store(503, Ordering::Relaxed);
    drain(&mut r).await;
    // One try per question, not a loop.
    let failed = r.fake.calls().len();
    assert_eq!(failed, 4);
    r.fake.refuse.store(0, Ordering::Relaxed);
    r.svc.tags("p0").await.unwrap();
    drain(&mut r).await;
    assert_eq!(r.svc.tags("p0").await.unwrap().players[0].games, 6);
}

#[tokio::test]
async fn a_rate_limit_is_passed_up() {
    let mut r = rig(Fake::ranked(6));
    r.fake.refuse.store(429, Ordering::Relaxed);
    r.svc.tags("p0").await.unwrap();
    assert!(r.fill.step(&r.fake).await.unwrap());
    assert!(r.fill.step(&r.fake).await.unwrap());
    assert!(r.fill.step(&r.fake).await.is_err());
}

#[tokio::test(start_paused = true)]
async fn the_filling_keeps_to_its_window() {
    let mut r = rig(Fake::ranked(40));
    r.fill.calls = (0..CALLS).map(|_| Instant::now()).collect();
    r.svc.tags("p0").await.unwrap();
    let start = Instant::now();
    assert!(r.fill.step(&r.fake).await.unwrap());
    assert!(start.elapsed() >= WINDOW);
}

#[tokio::test]
async fn only_the_newest_games_are_read() {
    let mut r = rig(Fake::ranked(40));
    r.svc.tags("p0").await.unwrap();
    drain(&mut r).await;
    assert_eq!(r.fake.calls().len(), 2 + HISTORY);
}

#[tokio::test]
async fn erased_players_are_left_alone() {
    let mut r = rig(Fake::ranked(6));
    r.repo.forget_puuid("p1").unwrap();
    let first = r.svc.tags("p0").await.unwrap();
    assert_eq!(first.players.len(), 1);
    drain(&mut r).await;
    assert!(!r.fake.calls().iter().any(|c| c == "list p1"));
}

#[tokio::test]
async fn other_maps_and_custom_games_have_no_tag() {
    for (queue, map) in [(450, 12), (0, 11)] {
        let mut r = rig(Fake {
            queue,
            map,
            ..Fake::ranked(6)
        });
        let tags = r.svc.tags("p0").await.unwrap();
        assert!(tags.players.is_empty() && !tags.partial);
        drain(&mut r).await;
        assert!(r.fake.calls().is_empty());
    }
}
