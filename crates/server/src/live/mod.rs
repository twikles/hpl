//! Live game of a player (spectator-v5), served by `GET /v1/live/{puuid}`.
//!
//! Source of the route and fields: the community OpenAPI schema
//! (github.com/MingweiSamuel/riotapi-schema),
//! `GET /lol/spectator/v5/active-games/by-summoner/{encryptedPUUID}`;
//! it answers 404 when the player is not in a game.
//!
//! Quota: 1 Riot call per game looked up. The live screen is an interactive
//! request (`Priority::Interactive`); friend-list checks are automatic, so
//! they use the background client and give up after [`PRESENCE_WAIT`].
//! Answers, including "not in a game", are cached for [`GAME_TTL`] so a
//! screen polling the same player costs at most 3 calls a minute.

use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use hpl_shared::{
    LiveBan, LiveDetails, LiveGame, LiveParticipant, LiveTags, LoadingScreen, MatchRanks, RiotId,
};

use crate::riot::client::{CurrentGameDto, LiveApi, PlayerApi, RiotError};
use cache::BoundedTtl;

pub mod cache;

pub mod loading;
pub mod players;
pub mod roles;
pub mod tags;

use players::{DetailsLimits, DetailsState};

pub const GAME_TTL: Duration = Duration::from_secs(20);
/// Most players whose game (or absence of one) is cached at once.
pub const MAX_CACHED_GAMES: usize = 512;
/// How old an answer may be for a friend-list check (`?presence=true`).
pub const PRESENCE_TTL: Duration = Duration::from_secs(2 * 60);
/// Longest a friend-list check waits for its background slot.
pub const PRESENCE_WAIT: Duration = Duration::from_secs(8);

#[derive(Debug, thiserror::Error)]
pub enum LiveError {
    #[error("pas en partie")]
    NotInGame,
    #[error("quota Riot atteint")]
    RateLimited,
    #[error("riot: {0}")]
    Riot(RiotError),
}

impl From<RiotError> for LiveError {
    fn from(e: RiotError) -> Self {
        match e {
            RiotError::Http { status: 404, .. } => LiveError::NotInGame,
            RiotError::Http { status: 429, .. } => LiveError::RateLimited,
            e => LiveError::Riot(e),
        }
    }
}

/// The routes' view of the service (object-safe, so the router is not generic).
pub trait LiveQueries: Send + Sync {
    fn game<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<Arc<LiveGame>, LiveError>>;
    /// The game as a friend-list check sees it (longer cache).
    fn presence<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<Arc<LiveGame>, LiveError>>;
    /// Rank and mastery of the ten players, within the call budget.
    fn details<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LiveDetails, LiveError>>;
    /// Rank and records of the players, for the loading screen.
    fn loading<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LoadingScreen, LiveError>>;
    /// Current rank of the players of a finished game, within the same budget.
    fn ranks<'a>(&'a self, match_id: &'a str, puuids: Vec<String>) -> BoxFuture<'a, MatchRanks>;
    /// Tags of the players of the running game, from stored matches.
    fn tags<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LiveTags, LiveError>>;
}

/// `asked` is the puuid the game was looked up with. Any other player with no
/// name (streamer mode) is given no puuid: it would tell who they are.
fn to_game(dto: CurrentGameDto, asked: &str) -> LiveGame {
    LiveGame {
        game_id: dto.game_id,
        queue_id: dto.game_queue_config_id,
        game_mode: dto.game_mode,
        map_id: dto.map_id,
        started_at_ms: dto.game_start_time,
        length_s: u64::try_from(dto.game_length).unwrap_or(0),
        bans: dto
            .banned_champions
            .iter()
            .filter_map(|b| {
                Some(LiveBan {
                    champion_id: u32::try_from(b.champion_id).ok()?,
                    team_id: b.team_id,
                    pick_turn: b.pick_turn,
                })
            })
            .collect(),
        participants: dto
            .participants
            .into_iter()
            .map(|p| (p.riot_id.as_deref().and_then(RiotId::parse), p))
            .map(|(riot_id, p)| LiveParticipant {
                puuid: p
                    .puuid
                    .filter(|id| !p.bot && (riot_id.is_some() || id == asked))
                    .unwrap_or_default(),
                riot_id,
                champion_id: p.champion_id,
                team_id: p.team_id,
                spell1_id: p.spell1_id,
                spell2_id: p.spell2_id,
                profile_icon_id: p.profile_icon_id,
                bot: p.bot,
                keystone_id: p.perks.as_ref().and_then(|k| k.perk_ids.first().copied()),
                primary_style: p.perks.as_ref().and_then(|k| k.perk_style),
                sub_style: p.perks.as_ref().and_then(|k| k.perk_sub_style),
                role: None,
            })
            .collect(),
    }
}

pub struct LiveService<R> {
    riot: R,
    /// Client of the automatic friend checks (`None`: `riot`).
    background: Option<R>,
    /// `None` = the player was not in a game (negative answers are cached too).
    games: BoundedTtl<Option<LiveGame>>,
    /// The same answers, kept [`PRESENCE_TTL`] for friend-list checks only.
    presence: BoundedTtl<Option<LiveGame>>,
    details: DetailsState,
    loading: loading::LoadingState,
    tags: Arc<tags::TagState>,
}

impl<R: LiveApi> LiveService<R> {
    pub fn new(riot: R) -> Self {
        Self::with_ttl(riot, GAME_TTL)
    }

    pub fn with_ttl(riot: R, ttl: Duration) -> Self {
        Self::with_limits(riot, ttl, DetailsLimits::default())
    }

    pub fn with_limits(riot: R, ttl: Duration, limits: DetailsLimits) -> Self {
        let loading = loading::LoadingState::default();
        let tags = Arc::new(tags::TagState::new(loading.lists.clone()));
        Self {
            riot,
            background: None,
            games: BoundedTtl::new(ttl, MAX_CACHED_GAMES),
            presence: BoundedTtl::new(PRESENCE_TTL, MAX_CACHED_GAMES),
            details: DetailsState::new(limits),
            loading,
            tags,
        }
    }

    /// Client used by [`presence`](Self::presence), at background priority.
    pub fn with_background(mut self, riot: R) -> Self {
        self.background = Some(riot);
        self
    }

    fn remember(&self, puuid: &str, game: Option<LiveGame>) {
        let game = Arc::new(game);
        self.games.put(puuid.to_string(), game.clone());
        self.presence.put(puuid.to_string(), game);
    }

    /// Same, for the friend list: an answer up to [`PRESENCE_TTL`] old is
    /// good enough, so people following the same player share one Riot call.
    pub async fn presence(&self, puuid: &str) -> Result<Arc<LiveGame>, LiveError> {
        match self.presence.get(puuid) {
            Some(hit) => hit
                .as_ref()
                .clone()
                .map(Arc::new)
                .ok_or(LiveError::NotInGame),
            None => {
                let riot = self.background.as_ref().unwrap_or(&self.riot);
                tokio::time::timeout(PRESENCE_WAIT, self.look_up(riot, puuid))
                    .await
                    .unwrap_or(Err(LiveError::RateLimited))
            }
        }
    }

    /// The player's current game. `NotInGame` when Riot answers 404.
    pub async fn game(&self, puuid: &str) -> Result<Arc<LiveGame>, LiveError> {
        if let Some(hit) = self.games.get(puuid) {
            return match hit.as_ref() {
                Some(g) => Ok(Arc::new(g.clone())),
                None => Err(LiveError::NotInGame),
            };
        }
        self.look_up(&self.riot, puuid).await
    }

    async fn look_up(&self, riot: &R, puuid: &str) -> Result<Arc<LiveGame>, LiveError> {
        match riot.current_game(puuid).await {
            Ok(dto) => {
                let game = to_game(dto, puuid);
                self.remember(puuid, Some(game.clone()));
                Ok(Arc::new(game))
            }
            Err(RiotError::Http { status: 404, .. }) => {
                self.remember(puuid, None);
                Err(LiveError::NotInGame)
            }
            Err(e) => Err(e.into()),
        }
    }
}

impl<R: LiveApi + PlayerApi + 'static> LiveQueries for LiveService<R> {
    fn game<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<Arc<LiveGame>, LiveError>> {
        Box::pin(LiveService::game(self, puuid))
    }

    fn presence<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<Arc<LiveGame>, LiveError>> {
        Box::pin(LiveService::presence(self, puuid))
    }

    fn details<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LiveDetails, LiveError>> {
        Box::pin(LiveService::details(self, puuid))
    }

    fn loading<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LoadingScreen, LiveError>> {
        Box::pin(LiveService::loading(self, puuid))
    }

    fn ranks<'a>(&'a self, match_id: &'a str, puuids: Vec<String>) -> BoxFuture<'a, MatchRanks> {
        Box::pin(async move { self.current_ranks(match_id, &puuids).await })
    }

    fn tags<'a>(&'a self, puuid: &'a str) -> BoxFuture<'a, Result<LiveTags, LiveError>> {
        Box::pin(LiveService::tags(self, puuid))
    }
}

#[cfg(test)]
mod tests {
    /// Riot writes a skipped ban as champion `-1`.
    #[test]
    fn a_skipped_ban_is_left_out_of_the_live_game() {
        let body = r#"{"gameId":1,"participants":[],"bannedChampions":[
            {"championId":-1,"teamId":100,"pickTurn":1},
            {"championId":22,"teamId":200,"pickTurn":6}]}"#;
        let dto: crate::riot::client::CurrentGameDto = serde_json::from_str(body).unwrap();
        let bans = super::to_game(dto, "").bans;
        assert_eq!(bans.len(), 1);
        assert_eq!(bans[0].champion_id, 22);
    }

    use super::*;
    use crate::riot::client::{BannedChampionDto, CurrentParticipantDto, MasteryDto, PerksDto};
    use std::sync::Mutex;

    #[derive(Default)]
    struct Fake {
        calls: Mutex<u32>,
        answer: Mutex<Option<Result<CurrentGameDto, u16>>>,
    }

    impl LiveApi for Arc<Fake> {
        async fn current_game(&self, _puuid: &str) -> Result<CurrentGameDto, RiotError> {
            *self.calls.lock().unwrap() += 1;
            match self.answer.lock().unwrap().clone().unwrap() {
                Ok(d) => Ok(d),
                Err(status) => Err(RiotError::Http {
                    status,
                    retry_after: None,
                }),
            }
        }
        async fn ranked_ids_since(&self, _: &str, _: i64) -> Result<Vec<String>, RiotError> {
            Ok(Vec::new())
        }
        async fn mastery_of(&self, _: &str, _: u32) -> Result<MasteryDto, RiotError> {
            Err(RiotError::Http {
                status: 404,
                retry_after: None,
            })
        }
    }

    fn dto() -> CurrentGameDto {
        CurrentGameDto {
            game_id: 77,
            game_mode: "CLASSIC".into(),
            map_id: 11,
            game_start_time: 1_700_000_000_000,
            game_length: 312,
            game_queue_config_id: 420,
            banned_champions: vec![BannedChampionDto {
                pick_turn: 1,
                champion_id: 266,
                team_id: 100,
            }],
            participants: vec![
                CurrentParticipantDto {
                    champion_id: 103,
                    perks: Some(PerksDto {
                        perk_ids: vec![8112, 8126],
                        perk_style: Some(8100),
                        perk_sub_style: Some(8000),
                    }),
                    profile_icon_id: 29,
                    team_id: 100,
                    puuid: Some("p1".into()),
                    spell1_id: 4,
                    spell2_id: 14,
                    riot_id: Some("Le Héros#EUW".into()),
                    ..Default::default()
                },
                CurrentParticipantDto {
                    champion_id: 22,
                    bot: true,
                    team_id: 200,
                    puuid: Some("ignored".into()),
                    ..Default::default()
                },
            ],
        }
    }

    fn service(
        answer: Result<CurrentGameDto, u16>,
        ttl: Duration,
    ) -> (LiveService<Arc<Fake>>, Arc<Fake>) {
        let fake = Arc::new(Fake::default());
        *fake.answer.lock().unwrap() = Some(answer);
        (LiveService::with_ttl(fake.clone(), ttl), fake)
    }

    #[tokio::test]
    async fn game_is_mapped_and_cached() {
        let (svc, fake) = service(Ok(dto()), Duration::from_secs(60));
        let g = svc.game("p1").await.unwrap();
        assert_eq!((g.game_id, g.queue_id, g.length_s), (77, 420, 312));
        assert_eq!(g.bans.len(), 1);
        let me = &g.participants[0];
        assert_eq!(me.riot_id, RiotId::parse("Le Héros#EUW"));
        assert_eq!(
            (me.keystone_id, me.primary_style, me.sub_style),
            (Some(8112), Some(8100), Some(8000))
        );
        // A bot has no puuid, whatever Riot sent.
        assert!(g.participants[1].bot && g.participants[1].puuid.is_empty());
        svc.game("p1").await.unwrap();
        assert_eq!(*fake.calls.lock().unwrap(), 1, "second read from the cache");
    }

    #[tokio::test]
    async fn not_in_game_is_cached_too() {
        let (svc, fake) = service(Err(404), Duration::from_secs(60));
        assert!(matches!(svc.game("p1").await, Err(LiveError::NotInGame)));
        assert!(matches!(svc.game("p1").await, Err(LiveError::NotInGame)));
        assert_eq!(*fake.calls.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn errors_map_and_are_not_cached() {
        let (svc, fake) = service(Err(429), Duration::from_secs(60));
        assert!(matches!(svc.game("p1").await, Err(LiveError::RateLimited)));
        assert!(matches!(svc.game("p1").await, Err(LiveError::RateLimited)));
        assert_eq!(*fake.calls.lock().unwrap(), 2);
        let (svc, _) = service(Err(500), Duration::from_secs(60));
        assert!(matches!(svc.game("p1").await, Err(LiveError::Riot(_))));
    }

    #[tokio::test]
    async fn the_game_cache_has_a_size_cap() {
        let (svc, _) = service(Err(404), Duration::from_secs(60));
        for i in 0..(MAX_CACHED_GAMES + 50) {
            let _ = svc.game(&format!("p{i}")).await;
        }
        assert!(svc.games.len() <= MAX_CACHED_GAMES);
    }

    #[tokio::test]
    async fn presence_reuses_an_answer_for_two_minutes_without_staling_the_game_route() {
        let (svc, fake) = service(Err(404), Duration::from_millis(30));
        assert!(matches!(
            svc.presence("p1").await,
            Err(LiveError::NotInGame)
        ));
        tokio::time::sleep(Duration::from_millis(60)).await;
        // Past the game TTL, presence still answers from its cache.
        assert!(matches!(
            svc.presence("p1").await,
            Err(LiveError::NotInGame)
        ));
        assert_eq!(*fake.calls.lock().unwrap(), 1);
        // The live screen is not served the two-minute answer.
        *fake.answer.lock().unwrap() = Some(Ok(dto()));
        assert_eq!(svc.game("p1").await.unwrap().game_id, 77);
        assert_eq!(*fake.calls.lock().unwrap(), 2);
        // What the live screen just read refreshes presence too.
        assert_eq!(svc.presence("p1").await.unwrap().game_id, 77);
        assert_eq!(*fake.calls.lock().unwrap(), 2);
    }

    #[tokio::test]
    async fn presence_errors_are_not_cached() {
        let (svc, fake) = service(Err(429), Duration::from_secs(60));
        assert!(matches!(
            svc.presence("p1").await,
            Err(LiveError::RateLimited)
        ));
        assert!(matches!(
            svc.presence("p1").await,
            Err(LiveError::RateLimited)
        ));
        assert_eq!(*fake.calls.lock().unwrap(), 2);
    }

    #[tokio::test]
    async fn friend_checks_use_the_background_client() {
        let (svc, player) = service(Err(404), Duration::from_secs(60));
        let crawl = Arc::new(Fake::default());
        *crawl.answer.lock().unwrap() = Some(Ok(dto()));
        let svc = svc.with_background(crawl.clone());
        assert_eq!(svc.presence("p1").await.unwrap().game_id, 77);
        assert_eq!(
            (*player.calls.lock().unwrap(), *crawl.calls.lock().unwrap()),
            (0, 1)
        );
        // The live screen stays interactive.
        assert!(matches!(svc.game("p2").await, Err(LiveError::NotInGame)));
        assert_eq!(
            (*player.calls.lock().unwrap(), *crawl.calls.lock().unwrap()),
            (1, 1)
        );
    }

    /// A call that never gets its slot in the limiter.
    struct Queued;

    impl LiveApi for Arc<Queued> {
        async fn current_game(&self, _: &str) -> Result<CurrentGameDto, RiotError> {
            std::future::pending().await
        }
        async fn ranked_ids_since(&self, _: &str, _: i64) -> Result<Vec<String>, RiotError> {
            Ok(Vec::new())
        }
        async fn mastery_of(&self, _: &str, _: u32) -> Result<MasteryDto, RiotError> {
            std::future::pending().await
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_friend_check_gives_up_when_the_background_queue_is_full() {
        let svc = LiveService::new(Arc::new(Queued)).with_background(Arc::new(Queued));
        assert!(matches!(
            svc.presence("p1").await,
            Err(LiveError::RateLimited)
        ));
    }

    #[tokio::test]
    async fn cache_expires() {
        let (svc, fake) = service(Ok(dto()), Duration::from_millis(30));
        svc.game("p1").await.unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;
        svc.game("p1").await.unwrap();
        assert_eq!(*fake.calls.lock().unwrap(), 2);
    }

    #[test]
    fn a_negative_game_length_during_loading_is_read_as_zero() {
        let dto: CurrentGameDto =
            serde_json::from_str(r#"{"gameId":1,"gameLength":-142}"#).unwrap();
        assert_eq!(to_game(dto, "").length_s, 0);
    }
}
