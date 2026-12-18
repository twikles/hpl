use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hpl_shared::{CrawlerStatus, Tier, TIERS};
use serde_json::Value;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::extract::extract_builds;
use crate::config::Config;
use crate::db::{DbError, Repo};
use crate::ddragon::{patch_of, DDragon, ItemKind};
use crate::player::parse::parse_match;
use crate::riot::client::{RiotApi, RiotError};

/// (tier, division) pairs seeded, highest first: league-exp-v4 serves the
/// apex tiers under division I. Top-down so that a seed cut short by an
/// error (it retries from the start) still refreshes the highest tiers.
pub const DIVISIONS: [(&str, &str); 31] = [
    ("CHALLENGER", "I"),
    ("GRANDMASTER", "I"),
    ("MASTER", "I"),
    ("DIAMOND", "I"),
    ("DIAMOND", "II"),
    ("DIAMOND", "III"),
    ("DIAMOND", "IV"),
    ("EMERALD", "I"),
    ("EMERALD", "II"),
    ("EMERALD", "III"),
    ("EMERALD", "IV"),
    ("PLATINUM", "I"),
    ("PLATINUM", "II"),
    ("PLATINUM", "III"),
    ("PLATINUM", "IV"),
    ("GOLD", "I"),
    ("GOLD", "II"),
    ("GOLD", "III"),
    ("GOLD", "IV"),
    ("SILVER", "I"),
    ("SILVER", "II"),
    ("SILVER", "III"),
    ("SILVER", "IV"),
    ("BRONZE", "I"),
    ("BRONZE", "II"),
    ("BRONZE", "III"),
    ("BRONZE", "IV"),
    ("IRON", "I"),
    ("IRON", "II"),
    ("IRON", "III"),
    ("IRON", "IV"),
];

const RANKED_SOLO_QUEUE: u64 = 420;
const SEED_INTERVAL: Duration = Duration::from_secs(6 * 3600);
/// Delay before retrying a seed that failed.
const SEED_RETRY: Duration = Duration::from_secs(5 * 60);
const PRUNE_INTERVAL: Duration = Duration::from_secs(24 * 3600);
const AUTH_PAUSE: Duration = Duration::from_secs(10 * 60);
const DDRAGON_RETRY: Duration = Duration::from_secs(60);
const NO_PLAYER_PAUSE: Duration = Duration::from_secs(30);
/// Breathing room between two players; the rate limiter does the real pacing.
const PLAYER_PAUSE: Duration = Duration::from_millis(50);
/// Short pause after a Riot or repo error that is not an auth error.
const ERROR_PAUSE: Duration = Duration::from_secs(5);

#[derive(Debug, thiserror::Error)]
pub enum CrawlError {
    #[error(transparent)]
    Riot(#[from] RiotError),
    #[error(transparent)]
    Db(#[from] DbError),
    #[error("data dragon indisponible")]
    DDragon,
}

fn is_auth(e: &RiotError) -> bool {
    matches!(
        e,
        RiotError::Http {
            status: 401 | 403,
            ..
        }
    )
}

fn is_rate_limited(e: &RiotError) -> bool {
    matches!(e, RiotError::Http { status: 429, .. })
}

fn patch_key(p: &str) -> Option<(u32, u32)> {
    let (a, b) = p.split_once('.')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Patches kept: `current` plus the previous one. The previous patch is the
/// newest known patch older than `current`; with none known it is computed as
/// major.minor-1 (when minor is 1 the season boundary is unknown, so only
/// `current` is kept).
fn allowed_patches(current: &str, known: &[String]) -> Vec<String> {
    let Some(cur) = patch_key(current) else {
        return vec![current.to_string()];
    };
    let previous = known
        .iter()
        .filter(|p| patch_key(p).is_some_and(|k| k < cur))
        .max_by_key(|p| patch_key(p))
        .cloned()
        .or_else(|| (cur.1 > 1).then(|| format!("{}.{}", cur.0, cur.1 - 1)));
    let mut v = vec![current.to_string()];
    v.extend(previous);
    v
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

fn banned_champions(info: &Value) -> Vec<u32> {
    info["teams"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|t| t["bans"].as_array().into_iter().flatten())
        .filter_map(|b| b["championId"].as_i64())
        .filter(|&c| c >= 0)
        .map(|c| c as u32)
        .collect()
}

struct Schedule {
    last_seed: Option<Instant>,
    next_seed_in: Duration,
    last_prune: Option<Instant>,
}

impl Schedule {
    fn due(last: Option<Instant>, every: Duration) -> bool {
        last.is_none_or(|t| t.elapsed() >= every)
    }
}

pub struct Crawler<R: RiotApi> {
    riot: R,
    repo: Arc<Repo>,
    ddragon: Arc<DDragon>,
    cfg: Config,
    status: Arc<RwLock<CrawlerStatus>>,
    /// Position in the tier rotation (see [`Crawler::next_player`]).
    tier_cursor: AtomicUsize,
}

impl<R: RiotApi> Crawler<R> {
    pub fn new(riot: R, repo: Arc<Repo>, ddragon: Arc<DDragon>, cfg: Config) -> Self {
        Self {
            riot,
            repo,
            ddragon,
            cfg,
            status: Arc::new(RwLock::new(CrawlerStatus::Idle)),
            tier_cursor: AtomicUsize::new(0),
        }
    }

    pub fn status_handle(&self) -> Arc<RwLock<CrawlerStatus>> {
        self.status.clone()
    }

    fn set_status(&self, s: CrawlerStatus) {
        *self.status.write().unwrap_or_else(|e| e.into_inner()) = s;
    }

    /// Updates the status for auth and rate-limit errors.
    fn note(&self, e: &RiotError) {
        if is_auth(e) {
            tracing::error!("Clé API Riot refusée (expirée ?)");
            self.set_status(CrawlerStatus::AuthError);
        } else if is_rate_limited(e) {
            self.set_status(CrawlerStatus::RateLimited);
        }
    }

    /// Current patch and the patches to keep. Fails when Data Dragon is
    /// unreachable or reports no version.
    async fn patches(&self) -> Result<(String, Vec<String>), CrawlError> {
        let current = match self.ddragon.current_patch().await {
            Ok(p) if !p.is_empty() => p,
            Ok(_) => return Err(CrawlError::DDragon),
            Err(e) => {
                tracing::warn!("data dragon: {}", crate::error_chain(&e));
                return Err(CrawlError::DDragon);
            }
        };
        let allowed = allowed_patches(&current, &self.repo.patches()?);
        Ok((current, allowed))
    }

    /// Pages 1..=max_pages of every division; a division stops at its first empty page.
    pub async fn seed(&self) -> Result<(), CrawlError> {
        for (tier, division) in DIVISIONS {
            for page in 1..=self.cfg.max_pages_per_division {
                let entries = self
                    .riot
                    .league_entries(tier, division, page)
                    .await
                    .inspect_err(|e| self.note(e))?;
                if entries.is_empty() {
                    break;
                }
                let players: Vec<_> = entries.into_iter().map(|e| (e.puuid, e.tier)).collect();
                self.repo.upsert_players(&players)?;
            }
        }
        Ok(())
    }

    /// Crawls the least recently crawled player; returns the matches stored.
    pub async fn crawl_one_player(&self) -> Result<usize, CrawlError> {
        Ok(self.crawl_next().await?.unwrap_or(0))
    }

    /// Next player to crawl, with their tier. Tiers take turns (highest
    /// first, then round-robin; tiers without players are skipped) and, inside
    /// a tier, the least recently crawled player goes first. Without the
    /// rotation, the never-crawled players that every seed brings in by the
    /// thousand in the big low tiers would always come first, and the small
    /// apex tiers would never be crawled again.
    fn next_player(&self) -> Result<Option<(String, Tier)>, DbError> {
        let start = self.tier_cursor.load(Ordering::Relaxed);
        for step in 0..TIERS.len() {
            let turn = (start + step) % TIERS.len();
            let tier = TIERS[TIERS.len() - 1 - turn];
            if let Some(puuid) = self.repo.next_player_in(tier)? {
                self.tier_cursor.store(turn + 1, Ordering::Relaxed);
                return Ok(Some((puuid, tier)));
            }
        }
        Ok(None)
    }

    /// `None` when there is no player to crawl.
    async fn crawl_next(&self) -> Result<Option<usize>, CrawlError> {
        let Some((puuid, tier)) = self.next_player()? else {
            return Ok(None);
        };
        let (_, allowed) = self.patches().await?;
        let items = self.ddragon.items().await.map_err(|e| {
            tracing::warn!("data dragon: {}", crate::error_chain(&e));
            CrawlError::DDragon
        })?;
        let start = now_secs() - self.cfg.match_lookback_days as i64 * 86_400;
        let ids = match self.riot.match_ids(&puuid, start).await {
            Ok(ids) => ids,
            Err(e) => {
                self.note(&e);
                if !is_auth(&e) && !is_rate_limited(&e) {
                    // Do not retry a failing player forever.
                    self.repo.mark_player_crawled(&puuid, now_secs())?;
                }
                return Err(e.into());
            }
        };
        let mut stored = 0;
        let mut rate_limited = false;
        for id in ids {
            if self.repo.has_match(&id)? {
                continue;
            }
            match self.process_match(&id, tier, &allowed, &items).await {
                Ok(true) => stored += 1,
                Ok(false) => {}
                Err(CrawlError::Riot(e)) if is_auth(&e) => {
                    self.note(&e);
                    return Err(e.into());
                }
                Err(CrawlError::Riot(e)) if is_rate_limited(&e) => {
                    // Not marked seen: picked up again on a later pass.
                    self.note(&e);
                    rate_limited = true;
                }
                Err(CrawlError::Riot(e)) => {
                    tracing::warn!("match {id} ignoré : {}", crate::error_chain(&e));
                    self.repo.mark_match_seen(&id)?;
                }
                Err(e) => return Err(e),
            }
        }
        self.repo.mark_player_crawled(&puuid, now_secs())?;
        self.set_status(if rate_limited {
            CrawlerStatus::RateLimited
        } else {
            CrawlerStatus::Ok
        });
        Ok(Some(stored))
    }

    /// Fetches and stores one match; `Ok(false)` when it is skipped (marked seen).
    ///
    /// The match is stored with `tier`, the tier of the player whose match
    /// list it came from. This approximates the game's rank: matchmaking pairs
    /// players of similar MMR, but the other nine may sit a tier above or
    /// below. A match reached through several players keeps the tier of the
    /// first one crawled (already-known matches are skipped).
    async fn process_match(
        &self,
        id: &str,
        tier: Tier,
        allowed: &[String],
        items: &HashMap<u32, ItemKind>,
    ) -> Result<bool, CrawlError> {
        let m = self.riot.get_match(id).await?;
        // Kept for the players' history (cheap: the body is already here).
        if let Some(summary) = parse_match(&m) {
            self.repo.put_match_summary(&summary)?;
        }
        let info = &m["info"];
        let patch = patch_of(info["gameVersion"].as_str().unwrap_or_default());
        if info["queueId"].as_u64() != Some(RANKED_SOLO_QUEUE) || !allowed.contains(&patch) {
            self.repo.mark_match_seen(id)?;
            return Ok(false);
        }
        let timeline = self.riot.timeline(id).await?;
        let builds = extract_builds(&m, &timeline, items);
        let created = info["gameCreation"].as_i64().unwrap_or(0);
        self.repo
            .insert_match(id, &patch, tier, created, &builds, &banned_champions(info))?;
        Ok(true)
    }

    /// One scheduling step; returns how long to sleep before the next one.
    async fn cycle(&self, sched: &mut Schedule) -> Duration {
        let (_, allowed) = match self.patches().await {
            Ok(p) => p,
            Err(e) => {
                tracing::warn!("cycle suspendu : {e}");
                return DDRAGON_RETRY;
            }
        };
        if Schedule::due(sched.last_prune, PRUNE_INTERVAL) {
            match self.repo.delete_patches_except(&allowed) {
                Ok(()) => sched.last_prune = Some(Instant::now()),
                Err(e) => {
                    tracing::error!("purge : {e}");
                    return ERROR_PAUSE;
                }
            }
        }
        if Schedule::due(sched.last_seed, sched.next_seed_in) {
            sched.last_seed = Some(Instant::now());
            sched.next_seed_in = SEED_INTERVAL;
            if let Err(e) = self.seed().await {
                tracing::warn!("seed : {}", crate::error_chain(&e));
                sched.next_seed_in = SEED_RETRY;
                if matches!(&e, CrawlError::Riot(r) if is_auth(r)) {
                    return AUTH_PAUSE;
                }
                return ERROR_PAUSE;
            }
        }
        match self.crawl_next().await {
            Ok(Some(_)) => PLAYER_PAUSE,
            Ok(None) => {
                self.set_status(CrawlerStatus::Idle);
                NO_PLAYER_PAUSE
            }
            Err(CrawlError::Riot(e)) if is_auth(&e) => AUTH_PAUSE,
            Err(CrawlError::DDragon) => DDRAGON_RETRY,
            Err(e) => {
                tracing::warn!("crawl : {}", crate::error_chain(&e));
                ERROR_PAUSE
            }
        }
    }

    /// Seeds every 6 h, prunes to [current, previous] daily, otherwise crawls.
    /// Returns promptly once `cancel` fires.
    pub async fn run(self, cancel: CancellationToken) {
        let mut sched = Schedule {
            last_seed: None,
            next_seed_in: SEED_INTERVAL,
            last_prune: None,
        };
        loop {
            let pause = tokio::select! {
                _ = cancel.cancelled() => return,
                d = self.cycle(&mut sched) => d,
            };
            tokio::select! {
                _ = cancel.cancelled() => return,
                _ = tokio::time::sleep(pause) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, VecDeque};
    use std::sync::Mutex;
    use std::time::Duration;

    use serde_json::{json, Value};
    use tokio::time::Instant;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::riot::client::LeagueEntry;
    use hpl_shared::{Bracket, Tier};

    #[derive(Default)]
    struct Script {
        league: HashMap<String, Vec<LeagueEntry>>,
        league_err: Option<u16>,
        ids: VecDeque<Result<Vec<String>, u16>>,
        matches: HashMap<String, Result<Value, u16>>,
        timeline_err: Option<u16>,
        log: Vec<(String, Instant)>,
        start_times: Vec<i64>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Script>>);

    impl Fake {
        fn with<T>(&self, f: impl FnOnce(&mut Script) -> T) -> T {
            f(&mut self.0.lock().unwrap())
        }
        fn calls(&self) -> Vec<String> {
            self.with(|s| s.log.iter().map(|(c, _)| c.clone()).collect())
        }
    }

    fn http_err(status: u16) -> RiotError {
        RiotError::Http {
            status,
            retry_after: None,
        }
    }

    impl RiotApi for Fake {
        async fn league_entries(
            &self,
            tier: &str,
            division: &str,
            page: u32,
        ) -> Result<Vec<LeagueEntry>, RiotError> {
            self.with(|s| {
                let key = format!("{tier}/{division}/{page}");
                s.log.push((format!("league {key}"), Instant::now()));
                if let Some(c) = s.league_err {
                    return Err(http_err(c));
                }
                Ok(s.league.get(&key).cloned().unwrap_or_default())
            })
        }
        async fn match_ids(&self, puuid: &str, start: i64) -> Result<Vec<String>, RiotError> {
            self.with(|s| {
                s.log.push((format!("ids {puuid}"), Instant::now()));
                s.start_times.push(start);
                match s.ids.pop_front() {
                    Some(Ok(v)) => Ok(v),
                    Some(Err(c)) => Err(http_err(c)),
                    None => Ok(vec![]),
                }
            })
        }
        async fn get_match(&self, id: &str) -> Result<Value, RiotError> {
            self.with(|s| {
                s.log.push((format!("match {id}"), Instant::now()));
                match s.matches.get(id) {
                    Some(Ok(v)) => Ok(v.clone()),
                    Some(Err(c)) => Err(http_err(*c)),
                    None => Err(http_err(404)),
                }
            })
        }
        async fn timeline(&self, id: &str) -> Result<Value, RiotError> {
            self.with(|s| {
                s.log.push((format!("timeline {id}"), Instant::now()));
                match s.timeline_err {
                    Some(c) => Err(http_err(c)),
                    None => Ok(serde_json::from_str(include_str!(
                        "../../tests/fixtures/timeline.json"
                    ))
                    .unwrap()),
                }
            })
        }
    }

    fn entry(puuid: &str) -> LeagueEntry {
        entry_in(puuid, "DIAMOND")
    }

    fn entry_in(puuid: &str, tier: &str) -> LeagueEntry {
        LeagueEntry {
            puuid: puuid.into(),
            tier: tier.into(),
            rank: "I".into(),
        }
    }

    fn match_json(id: &str, queue: u64, version: &str) -> Value {
        let mut m: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match.json")).unwrap();
        m["metadata"]["matchId"] = json!(id);
        m["info"]["queueId"] = json!(queue);
        m["info"]["gameVersion"] = json!(version);
        m["info"]["gameCreation"] = json!(1_700_000_000_000i64);
        m["info"]["teams"] = json!([
            {"bans": [{"championId": 11, "pickTurn": 1}, {"championId": -1, "pickTurn": 2}]},
            {"bans": [{"championId": 22, "pickTurn": 6}]}
        ]);
        m
    }

    fn cfg() -> Config {
        let env = HashMap::from([("RIOT_API_KEY".to_string(), "k".to_string())]);
        let mut c = Config::from_env_map(&env).unwrap();
        c.max_pages_per_division = 3;
        c
    }

    struct Env {
        fake: Fake,
        repo: Arc<Repo>,
        crawler: Crawler<Fake>,
        _server: MockServer,
    }

    async fn setup(versions: Value) -> Env {
        let server = MockServer::start().await;
        Mock::given(path("/api/versions.json"))
            .respond_with(ResponseTemplate::new(200).set_body_json(versions.clone()))
            .mount(&server)
            .await;
        let latest = versions[0].as_str().unwrap_or("0.0.1").to_string();
        Mock::given(path(format!("/cdn/{latest}/data/fr_FR/item.json")))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_string(include_str!("../../tests/fixtures/items.json")),
            )
            .mount(&server)
            .await;
        // No HTTP timeouts: paused virtual time would fire them while waiting
        // on the mock server.
        let dd = Arc::new(DDragon::with_config(
            Some(server.uri()),
            DDragon::CACHE_TTL,
            None,
            None,
        ));
        // Warm the cache so paused virtual time never races real network I/O.
        let _ = dd.current_patch().await;
        let _ = dd.items().await;
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        let fake = Fake::default();
        let crawler = Crawler::new(fake.clone(), repo.clone(), dd, cfg());
        Env {
            fake,
            repo,
            crawler,
            _server: server,
        }
    }

    async fn env() -> Env {
        setup(json!(["26.10.1", "26.9.1"])).await
    }

    #[tokio::test(start_paused = true)]
    async fn seed_stops_division_at_first_empty_page_and_upserts_players() {
        let e = env().await;
        e.fake.with(|s| {
            s.league
                .insert("CHALLENGER/I/1".into(), vec![entry("p1"), entry("p2")]);
            // Page 3 must never be requested once page 2 is empty.
            s.league.insert("CHALLENGER/I/3".into(), vec![entry("p3")]);
        });
        e.crawler.seed().await.unwrap();
        let calls = e.fake.calls();
        assert!(calls.contains(&"league CHALLENGER/I/2".to_string()));
        assert!(!calls.contains(&"league CHALLENGER/I/3".to_string()));
        // 2 for challenger + 1 per other division (3 apex + 7 tiers x 4).
        assert_eq!(calls.len(), 32, "{calls:?}");
        let mut seen = vec![];
        for at in 1..=2 {
            let p = e.repo.next_player().unwrap().unwrap();
            e.repo.mark_player_crawled(&p, at).unwrap();
            seen.push(p);
        }
        seen.sort();
        assert_eq!(seen, ["p1", "p2"]);
    }

    #[tokio::test(start_paused = true)]
    async fn crawl_one_player_stores_ranked_solo_and_skips_other_queue() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids
                .push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into(), "EUW1_3".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 440, "26.10.1.1")));
            // Old patch: seen but not stored.
            s.matches
                .insert("EUW1_3".into(), Ok(match_json("EUW1_3", 420, "25.1.1.1")));
        });
        let before = std::time::SystemTime::now();
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        let secs = before
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let start = e.fake.with(|s| s.start_times[0]);
        let lookback = 7 * 86_400;
        assert!((secs - lookback - 2..=secs - lookback + 5).contains(&start));
        assert_eq!(e.repo.match_count("26.10", Bracket::All).unwrap(), 1);
        assert!(e.repo.has_match("EUW1_2").unwrap());
        assert!(e.repo.has_match("EUW1_3").unwrap());
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.ban_count("26.10", 22, Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.patches().unwrap(), ["26.10"]);
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
        // The player was marked crawled: a second pass has no one new to prefer,
        // and already-seen matches are not fetched again.
        e.fake.with(|s| s.ids.push_back(Ok(vec!["EUW1_1".into()])));
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 0);
        let fetched = e
            .fake
            .calls()
            .iter()
            .filter(|c| c.starts_with("match "))
            .count();
        assert_eq!(fetched, 3);
    }

    #[tokio::test(start_paused = true)]
    async fn failing_match_is_marked_seen_and_cycle_goes_on() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into()]));
            s.matches.insert("EUW1_1".into(), Err(404));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert!(e.repo.has_match("EUW1_1").unwrap());
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
    }

    #[tokio::test(start_paused = true)]
    async fn previous_patch_comes_from_known_patches_then_computed() {
        assert_eq!(
            allowed_patches("26.10", &["26.10".into(), "26.8".into()]),
            ["26.10", "26.8"]
        );
        assert_eq!(allowed_patches("26.10", &[]), ["26.10", "26.9"]);
        assert_eq!(allowed_patches("26.1", &[]), ["26.1"]);
    }

    #[tokio::test(start_paused = true)]
    async fn auth_error_pauses_ten_minutes() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| s.ids.push_back(Err(401)));
        let status = e.crawler.status_handle();
        let fake = e.fake.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(*status.read().unwrap(), CrawlerStatus::AuthError);
        let n = fake.calls().len();
        assert!(n > 0);
        tokio::time::sleep(Duration::from_secs(590)).await;
        assert_eq!(fake.calls().len(), n, "no riot call before 600 s");
        tokio::time::sleep(Duration::from_secs(20)).await;
        assert!(fake.calls().len() > n, "retries after 600 s");
        cancel.cancel();
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn rate_limited_then_continues() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into()]));
            s.matches.insert("EUW1_1".into(), Err(429));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::RateLimited
        );
        // The rate-limited match was not marked seen: it is retried next time.
        assert!(!e.repo.has_match("EUW1_1").unwrap());
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
    }

    #[tokio::test(start_paused = true)]
    async fn unavailable_ddragon_does_not_crawl_or_prune_and_cancel_is_prompt() {
        let e = setup(json!([])).await; // empty versions -> empty patch
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.repo
            .insert_match("old", "20.1", Tier::Diamond, 1, &[], &[])
            .unwrap();
        let fake = e.fake.clone();
        let repo = e.repo.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(30)).await;
        assert!(!fake.calls().iter().any(|c| c.starts_with("ids ")));
        assert_eq!(repo.patches().unwrap(), ["20.1"]);
        cancel.cancel();
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn run_seeds_prunes_crawls_and_idles_without_players() {
        let e = env().await;
        e.repo
            .insert_match("old", "20.1", Tier::Diamond, 1, &[], &[])
            .unwrap();
        // Newest known patch before the current one is kept as "previous".
        e.repo
            .insert_match("prev", "26.8", Tier::Diamond, 1, &[], &[])
            .unwrap();
        e.fake.with(|s| {
            s.league.insert("DIAMOND/I/1".into(), vec![entry("p1")]);
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        let status = e.crawler.status_handle();
        let repo = e.repo.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(repo.patches().unwrap(), ["26.10", "26.8"]); // 20.1 pruned
        assert_eq!(*status.read().unwrap(), CrawlerStatus::Ok);
        cancel.cancel();
        tokio::time::timeout(Duration::from_secs(1), task)
            .await
            .unwrap()
            .unwrap();
    }

    #[test]
    fn divisions_cover_every_tier_top_down() {
        assert_eq!(DIVISIONS.len(), 31);
        assert_eq!(DIVISIONS[0], ("CHALLENGER", "I"));
        assert_eq!(DIVISIONS[30], ("IRON", "IV"));
        for t in hpl_shared::TIERS {
            let n = DIVISIONS.iter().filter(|(x, _)| *x == t.as_riot()).count();
            let apex = t >= Tier::Master;
            assert_eq!(n, if apex { 1 } else { 4 }, "{t:?}");
        }
        // Highest first: a seed cut short by an error still has the top tiers.
        let ranks: Vec<u8> = DIVISIONS
            .iter()
            .map(|(t, _)| Tier::from_riot(t).unwrap().rank())
            .collect();
        assert!(ranks.windows(2).all(|w| w[0] >= w[1]), "{ranks:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn seed_stores_each_player_tier() {
        let e = env().await;
        e.fake.with(|s| {
            s.league
                .insert("GOLD/II/1".into(), vec![entry_in("g", "GOLD")]);
            s.league
                .insert("IRON/IV/1".into(), vec![entry_in("i", "IRON")]);
        });
        e.crawler.seed().await.unwrap();
        assert!(e.fake.calls().contains(&"league IRON/IV/1".to_string()));
        assert_eq!(
            e.repo.next_player_in(Tier::Gold).unwrap().as_deref(),
            Some("g")
        );
        assert_eq!(
            e.repo.next_player_in(Tier::Iron).unwrap().as_deref(),
            Some("i")
        );
    }

    #[tokio::test(start_paused = true)]
    async fn match_gets_the_tier_of_the_crawled_player() {
        let e = env().await;
        e.repo
            .upsert_players(&[("g".into(), "GOLD".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::Gold).unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::Platinum).unwrap(), 0);
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::Gold).unwrap(), 1);
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::Platinum).unwrap(), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn crawl_rotates_tiers_so_a_big_tier_never_starves_a_small_one() {
        let e = env().await;
        // Many never-crawled iron players, one master already crawled once:
        // least-recently-crawled alone would crawl every iron player first.
        let iron: Vec<(String, String)> = (0..20)
            .map(|i| (format!("iron{i:02}"), "IRON".to_string()))
            .collect();
        e.repo.upsert_players(&iron).unwrap();
        e.repo
            .upsert_players(&[("m".into(), "MASTER".into())])
            .unwrap();
        e.repo.mark_player_crawled("m", 1).unwrap();
        for _ in 0..4 {
            e.crawler.crawl_one_player().await.unwrap();
        }
        let crawled: Vec<String> = e
            .fake
            .calls()
            .into_iter()
            .filter_map(|c| c.strip_prefix("ids ").map(String::from))
            .collect();
        assert_eq!(crawled, ["m", "iron00", "m", "iron01"]);
    }

    #[tokio::test(start_paused = true)]
    async fn crawled_match_summary_is_kept_for_the_history() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        let mut full: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        full["metadata"]["matchId"] = json!("EUW1_7");
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_7".into()]));
            s.matches.insert("EUW1_7".into(), Ok(full));
        });
        e.crawler.crawl_one_player().await.unwrap();
        let m = e.repo.match_summary("EUW1_7").unwrap().unwrap();
        assert_eq!(m.participants.len(), 10);
    }
}
