//! Pro Builds: resolves the listed accounts and keeps their recent ranked
//! games, within a small fixed share of the region's Riot budget.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use hpl_shared::{LadderQueue, ProBuild, ProList, ProPlayer, ProSource, Region, Role, Tier};
use serde::Deserialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::db::{DbError, ProAccount, ProGameRow, ProState, Repo};
use crate::riot::client::{PlayerApi, RiotApi, RiotError};

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ListedAccount {
    pub player: String,
    #[serde(default)]
    pub team: String,
    #[serde(default)]
    pub role: String,
    pub region: Region,
    pub game_name: String,
    pub tag_line: String,
    /// Guessed tag (second file): kept only if Master or above.
    #[serde(skip)]
    pub probable: bool,
}

#[derive(Debug, Default)]
pub struct Roster {
    pub accounts: Vec<ListedAccount>,
    pub source: ProSource,
}

#[derive(Deserialize)]
struct File {
    #[serde(default)]
    fetched: String,
    accounts: Vec<ListedAccount>,
}

/// Riot ID as stored: Riot ignores the case.
fn key(game_name: &str, tag_line: &str) -> (String, String) {
    (game_name.to_lowercase(), tag_line.to_lowercase())
}

impl ListedAccount {
    fn key(&self) -> (String, String) {
        key(&self.game_name, &self.tag_line)
    }
}

impl Roster {
    pub fn parse(json: &str) -> Result<Roster, serde_json::Error> {
        let file: File = serde_json::from_str(json)?;
        Ok(Roster {
            accounts: file.accounts,
            source: ProSource {
                name: "Leaguepedia".into(),
                url: "https://lol.fandom.com".into(),
                license: "CC BY-SA 3.0".into(),
                license_url: "https://creativecommons.org/licenses/by-sa/3.0/".into(),
                fetched: file.fetched,
            },
        })
    }

    /// Adds the accounts whose tag was guessed.
    pub fn with_candidates(mut self, json: &str) -> Result<Roster, serde_json::Error> {
        let file: File = serde_json::from_str(json)?;
        let mut known: HashSet<_> = self.accounts.iter().map(|a| (a.region, a.key())).collect();
        for mut account in file.accounts {
            if known.insert((account.region, account.key())) {
                account.probable = true;
                self.accounts.push(account);
            }
        }
        Ok(self)
    }

    /// The lists shipped with the server.
    pub fn embedded(candidates: bool) -> Roster {
        let read = || {
            let confirmed = Self::parse(include_str!("../pros/pros.json"))?;
            if candidates {
                confirmed.with_candidates(include_str!("../pros/pros-candidats.json"))
            } else {
                Ok(confirmed)
            }
        };
        read().unwrap_or_else(|e: serde_json::Error| {
            tracing::error!("liste des pros illisible : {e}");
            Roster::default()
        })
    }

    fn of(&self, region: Region) -> impl Iterator<Item = &ListedAccount> {
        self.accounts.iter().filter(move |a| a.region == region)
    }
}

/// What one step did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// One Riot call was made.
    Called,
    /// The Riot call failed: wait longer.
    Failed,
    Idle,
}

/// Between two Riot calls of one region: 10 per 2 minutes, a tenth of the key.
const CALL_EVERY: Duration = Duration::from_secs(12);
const AFTER_FAILURE: Duration = Duration::from_secs(120);
const WHEN_IDLE: Duration = Duration::from_secs(60);
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;
/// An account's games are listed again after this.
const POLL_EVERY_MS: i64 = 3 * HOUR_MS;
/// An unknown Riot ID is asked again after this; a guessed one much later.
const RETRY_MS: i64 = 7 * DAY_MS;
const RETRY_GUESS_MS: i64 = 30 * DAY_MS;
/// Games looked for, and games kept.
const LOOKBACK_MS: i64 = 14 * DAY_MS;
const KEPT_MS: i64 = 30 * DAY_MS;
/// New games fetched per account and per listing, newest first.
const PER_POLL: usize = 10;
/// Shorter than this is a remake.
const REMAKE_S: u32 = 300;

#[derive(Default)]
pub struct Collector {
    /// Games listed and not fetched yet: (puuid, match id).
    pub pending: VecDeque<(String, String)>,
}

impl Collector {
    /// Makes at most one Riot call: a listed game first, then an unresolved
    /// account, a due listing, and last an unresolved guess.
    pub async fn step<R: RiotApi + PlayerApi>(
        &mut self,
        riot: &R,
        repo: &Repo,
        roster: &Roster,
        region: Region,
        now_ms: i64,
    ) -> Step {
        match self.try_step(riot, repo, roster, region, now_ms).await {
            Ok(step) => step,
            Err(e) => {
                tracing::warn!("pro builds : {e}");
                Step::Failed
            }
        }
    }

    async fn try_step<R: RiotApi + PlayerApi>(
        &mut self,
        riot: &R,
        repo: &Repo,
        roster: &Roster,
        region: Region,
        now_ms: i64,
    ) -> Result<Step, Failure> {
        while let Some((puuid, match_id)) = self.pending.pop_front() {
            if repo.any_forgotten(&[&puuid])? {
                continue;
            }
            let game = match riot.get_match(&match_id).await {
                Ok(game) => Some(game),
                Err(RiotError::Http { status: 404, .. }) => None,
                Err(e) => return Err(e.into()),
            };
            save_game(repo, &match_id, &puuid, game.as_ref(), now_ms)?;
            return Ok(Step::Called);
        }

        let stored: HashMap<(String, String), ProAccount> = repo
            .pro_accounts()?
            .into_iter()
            .map(|a| ((a.name.clone(), a.tag.clone()), a))
            .collect();
        let to_resolve = |probable: bool| {
            roster.of(region).find(|a| {
                let retry = if probable { RETRY_GUESS_MS } else { RETRY_MS };
                a.probable == probable
                    && stored.get(&a.key()).is_none_or(|s| {
                        s.state == ProState::NotFound && now_ms - s.checked_at_ms > retry
                    })
            })
        };
        if let Some(account) = to_resolve(false) {
            return resolve(riot, repo, account, now_ms).await;
        }

        let due = roster
            .of(region)
            .filter_map(|a| stored.get(&a.key()))
            .filter(|s| s.state == ProState::Resolved && now_ms - s.polled_at_ms >= POLL_EVERY_MS)
            .min_by_key(|s| s.polled_at_ms);
        if let Some(account) = due {
            let Some(puuid) = account.puuid.clone() else {
                return Ok(Step::Idle);
            };
            let listed = riot.match_ids(&puuid, (now_ms - LOOKBACK_MS) / 1000).await;
            let ids = match listed {
                Ok(ids) => ids,
                Err(e) => {
                    // Its turn is taken, or it would be asked first for ever.
                    if own_failure(&e) {
                        repo.save_pro_account(&ProAccount {
                            polled_at_ms: now_ms,
                            ..account.clone()
                        })?;
                    }
                    return Err(e.into());
                }
            };
            let mut new = 0;
            for id in ids {
                if new < PER_POLL && !repo.has_pro_game(&id, &puuid)? {
                    self.pending.push_back((puuid.clone(), id));
                    new += 1;
                }
            }
            repo.save_pro_account(&ProAccount {
                polled_at_ms: now_ms,
                ..account.clone()
            })?;
            return Ok(Step::Called);
        }

        // A guess is judged against the ladder: wait until it is stored.
        if repo
            .ladder_fetched_at(LadderQueue::Solo, Tier::Master)?
            .is_some()
        {
            if let Some(account) = to_resolve(true) {
                return resolve(riot, repo, account, now_ms).await;
            }
        }
        Ok(Step::Idle)
    }
}

#[derive(Debug, thiserror::Error)]
enum Failure {
    #[error("Riot : {0}")]
    Riot(#[from] RiotError),
    #[error(transparent)]
    Db(#[from] DbError),
}

/// Whether Riot refused this account, rather than the key, the quota or the
/// network, which every account would meet.
fn own_failure(e: &RiotError) -> bool {
    matches!(e, RiotError::Http { status, .. } if !matches!(status, 401 | 403 | 429))
}

async fn resolve<R: PlayerApi>(
    riot: &R,
    repo: &Repo,
    account: &ListedAccount,
    now_ms: i64,
) -> Result<Step, Failure> {
    let found = match riot
        .account_by_riot_id(&account.game_name, &account.tag_line)
        .await
    {
        Ok(found) => Some(found.puuid),
        Err(RiotError::Http {
            status: 400 | 404, ..
        }) => None,
        Err(e) => {
            // Set aside until the next round of polls, not asked first again.
            if own_failure(&e) {
                let retry = if account.probable {
                    RETRY_GUESS_MS
                } else {
                    RETRY_MS
                };
                let (name, tag) = account.key();
                repo.save_pro_account(&ProAccount {
                    name,
                    tag,
                    puuid: None,
                    state: ProState::NotFound,
                    checked_at_ms: now_ms - retry + POLL_EVERY_MS,
                    polled_at_ms: 0,
                })?;
            }
            return Err(e.into());
        }
    };
    let (state, puuid) = match found {
        Some(p) if repo.any_forgotten(&[&p])? => (ProState::Excluded, None),
        Some(p) if account.probable && !repo.is_apex(&p)? => (ProState::NotFound, None),
        Some(p) => (ProState::Resolved, Some(p)),
        None => (ProState::NotFound, None),
    };
    let (name, tag) = account.key();
    repo.save_pro_account(&ProAccount {
        name,
        tag,
        puuid,
        state,
        checked_at_ms: now_ms,
        polled_at_ms: 0,
    })?;
    Ok(Step::Called)
}

/// The row of `puuid` in a match-v5 game, without any name or identifier.
fn read_game(game: &Value, puuid: &str) -> Option<ProBuild> {
    let info = &game["info"];
    let all = info["participants"].as_array()?;
    let me = all.iter().find(|p| p["puuid"].as_str() == Some(puuid))?;
    let duration_s = crate::crawler::extract::duration_s(&info["gameDuration"])?;
    let remake = all
        .iter()
        .any(|p| p["gameEndedInEarlySurrender"].as_bool() == Some(true));
    if duration_s < REMAKE_S || remake {
        return None;
    }
    let n = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok());
    let position = me["teamPosition"].as_str().unwrap_or_default();
    let styles = me["perks"]["styles"].as_array()?;
    let (primary, sub) = (styles.first()?, styles.get(1)?);
    let perk_ids = [primary, sub]
        .iter()
        .flat_map(|s| s["selections"].as_array().into_iter().flatten())
        .filter_map(|s| n(&s["perk"]))
        .collect();
    let mut spells = [n(&me["summoner1Id"])?, n(&me["summoner2Id"])?];
    spells.sort_unstable();
    let item = |i: usize| n(&me[format!("item{i}").as_str()]).filter(|id| *id != 0);
    Some(ProBuild {
        role: Role::from_team_position(position),
        champion_id: n(&me["championId"])?,
        opponent_champion_id: all
            .iter()
            .filter(|p| !position.is_empty() && p["teamId"] != me["teamId"])
            .find(|p| p["teamPosition"].as_str() == Some(position))
            .and_then(|p| n(&p["championId"])),
        win: me["win"].as_bool()?,
        kills: n(&me["kills"])?,
        deaths: n(&me["deaths"])?,
        assists: n(&me["assists"])?,
        primary_style_id: n(&primary["style"])?,
        sub_style_id: n(&sub["style"])?,
        perk_ids,
        shard_ids: ["offense", "flex", "defense"]
            .iter()
            .filter_map(|k| n(&me["perks"]["statPerks"][*k]))
            .collect(),
        spells,
        items: (0..6).filter_map(item).collect(),
        trinket: item(6),
        duration_s,
        played_at_ms: info["gameCreation"].as_u64()?,
        patch: crate::ddragon::patch_of(info["gameVersion"].as_str()?),
        ..ProBuild::default()
    })
}

fn role_key(role: Role) -> &'static str {
    match role {
        Role::Top => "top",
        Role::Jungle => "jungle",
        Role::Mid => "mid",
        Role::Adc => "adc",
        Role::Support => "support",
    }
}

fn save_game(
    repo: &Repo,
    match_id: &str,
    puuid: &str,
    game: Option<&Value>,
    now_ms: i64,
) -> Result<(), DbError> {
    let build = game.and_then(|g| read_game(g, puuid));
    repo.save_pro_game(&ProGameRow {
        match_id,
        puuid,
        played_at_ms: build
            .as_ref()
            .map_or(now_ms, |b| i64::try_from(b.played_at_ms).unwrap_or(now_ms)),
        champion_id: build.as_ref().map_or(0, |b| b.champion_id),
        role: build.as_ref().and_then(|b| b.role).map(role_key),
        body: build.map(|b| serde_json::to_string(&b)).transpose()?,
    })
}

/// Drops what is kept for accounts no longer listed, and old games.
pub fn prune(repo: &Repo, roster: &Roster, region: Region, now_ms: i64) {
    let listed: HashSet<_> = roster.of(region).map(ListedAccount::key).collect();
    let done = repo.pro_accounts().and_then(|stored| {
        for a in stored {
            if !listed.contains(&(a.name.clone(), a.tag.clone())) {
                repo.delete_pro_account(&a.name, &a.tag)?;
            }
        }
        repo.delete_pro_games_before(now_ms - KEPT_MS)
    });
    if let Err(e) = done {
        tracing::warn!("pro builds : nettoyage impossible : {e}");
    }
}

/// Resolves and collects one region until `cancel`.
pub async fn run<R: RiotApi + PlayerApi>(
    riot: R,
    repo: Arc<Repo>,
    roster: Arc<Roster>,
    region: Region,
    cancel: CancellationToken,
) {
    let now = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
    };
    let mut collector = Collector::default();
    let mut pruned_at = 0;
    loop {
        if now() - pruned_at >= DAY_MS {
            pruned_at = now();
            prune(&repo, &roster, region, pruned_at);
        }
        let step = tokio::select! {
            step = collector.step(&riot, &repo, &roster, region, now()) => step,
            () = cancel.cancelled() => return,
        };
        let pause = match step {
            Step::Called => CALL_EVERY,
            Step::Failed => AFTER_FAILURE,
            Step::Idle => WHEN_IDLE,
        };
        tokio::select! {
            () = tokio::time::sleep(pause) => {}
            () = cancel.cancelled() => return,
        }
    }
}

/// The games of one champion over `sources`, newest first.
pub fn builds(
    sources: &[(Region, &Repo)],
    roster: &Roster,
    champion_id: u32,
    role: Option<Role>,
    limit: usize,
) -> Result<Vec<ProBuild>, DbError> {
    let mut out = Vec::new();
    for (region, repo) in sources {
        let listed: HashMap<_, _> = roster.of(*region).map(|a| (a.key(), a)).collect();
        let owners: HashMap<String, &ListedAccount> = repo
            .pro_accounts()?
            .into_iter()
            .filter_map(|a| Some((a.puuid?, *listed.get(&(a.name, a.tag))?)))
            .collect();
        for (puuid, body) in repo.pro_games_of(champion_id, role.map(role_key), limit)? {
            let Some(owner) = owners.get(&puuid) else {
                continue;
            };
            let build: ProBuild = serde_json::from_str(&body)?;
            out.push(ProBuild {
                player: owner.player.clone(),
                team: owner.team.clone(),
                region: *region,
                probable: owner.probable,
                ..build
            });
        }
    }
    out.sort_by_key(|b| std::cmp::Reverse(b.played_at_ms));
    out.truncate(limit);
    Ok(out)
}

/// The listed players: those with a confirmed account or a verified guess.
/// Someone who asked to be erased is not named at all.
pub fn list(sources: &[(Region, &Repo)], roster: &Roster) -> Result<ProList, DbError> {
    let mut stored = HashMap::new();
    let mut counts = HashMap::new();
    for (region, repo) in sources {
        for a in repo.pro_accounts()? {
            stored.insert((*region, (a.name.clone(), a.tag.clone())), a);
        }
        counts.extend(repo.pro_game_counts()?);
    }
    let mut order = Vec::new();
    let mut players: HashMap<(&str, &str), ProPlayer> = HashMap::new();
    let mut erased = HashSet::new();
    for account in &roster.accounts {
        let who = (account.player.as_str(), account.team.as_str());
        let known = stored.get(&(account.region, account.key()));
        if known.is_some_and(|a| a.state == ProState::Excluded) {
            erased.insert(who);
        }
        let verified = known.is_some_and(|a| a.state == ProState::Resolved);
        if account.probable && !verified {
            continue;
        }
        let player = players.entry(who).or_insert_with(|| {
            order.push(who);
            ProPlayer {
                player: account.player.clone(),
                team: account.team.clone(),
                role: account.role.clone(),
                probable: true,
                ..ProPlayer::default()
            }
        });
        player.probable &= account.probable;
        if !player.regions.contains(&account.region) {
            player.regions.push(account.region);
        }
        let count = known
            .and_then(|a| a.puuid.as_ref())
            .and_then(|p| counts.get(p));
        if let Some((games, last)) = count {
            player.games += games;
            player.last_played_ms = player.last_played_ms.max(u64::try_from(*last).ok());
        }
    }
    Ok(ProList {
        players: order
            .into_iter()
            .filter(|who| !erased.contains(who))
            .filter_map(|who| players.remove(&who))
            .collect(),
        source: roster.source.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use crate::riot::client::RiotClient;
    use crate::riot::rate_limiter::{Limit, RateLimiter};
    use hpl_shared::{LadderQueue, Tier};
    use serde_json::{json, Value};
    use std::sync::Arc;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const NOW: i64 = 1_800_000_000_000;
    const DAY: i64 = 86_400_000;

    fn file(accounts: Value) -> String {
        json!({"source": "Leaguepedia (lol.fandom.com), CC BY-SA 3.0",
               "fetched": "2026-12-23", "accounts": accounts})
        .to_string()
    }

    fn roster() -> Roster {
        Roster::parse(&file(json!([
            {"player": "Alpha", "team": "Team A", "role": "Mid", "region": "euw",
             "gameName": "Alpha Smurf", "tagLine": "EU"},
            {"player": "Beta", "team": "Team B", "role": "Top", "region": "kr",
             "gameName": "Beta", "tagLine": "KR1"},
        ])))
        .unwrap()
    }

    fn guessed() -> Roster {
        Roster::parse(&file(json!([])))
            .unwrap()
            .with_candidates(&file(json!([
                {"player": "Gamma", "team": "Team C", "role": "Mid", "region": "euw",
                 "gameName": "Gamma", "tagLine": "EUW"},
            ])))
            .unwrap()
    }

    fn participant(puuid: &str, team: u32, champion: u32, position: &str) -> Value {
        json!({
            "puuid": puuid, "teamId": team, "championId": champion, "teamPosition": position,
            "win": team == 100, "kills": 7, "deaths": 2, "assists": 9,
            "summoner1Id": 14, "summoner2Id": 4,
            "item0": 3089, "item1": 0, "item2": 3020, "item3": 0, "item4": 0, "item5": 0,
            "item6": 3364,
            "riotIdGameName": "x", "riotIdTagline": "y",
            "perks": {
                "statPerks": {"offense": 5008, "flex": 5010, "defense": 5001},
                "styles": [
                    {"style": 8100, "selections": [{"perk": 8112}, {"perk": 8139}]},
                    {"style": 8200, "selections": [{"perk": 8210}]}
                ]
            }
        })
    }

    fn game(duration: u32) -> Value {
        json!({"info": {
            "gameCreation": NOW - 3_600_000, "gameDuration": duration,
            "gameVersion": "26.14.1.1", "queueId": 420,
            "participants": [
                participant("puuid-a", 100, 103, "MIDDLE"),
                participant("other-1", 100, 64, "JUNGLE"),
                participant("other-2", 200, 238, "MIDDLE"),
            ]
        }})
    }

    async fn riot(server: &MockServer) -> RiotClient {
        let mut env = std::collections::HashMap::new();
        env.insert("RIOT_API_KEY".to_string(), "k".to_string());
        let cfg = Config::from_env_map(&env).unwrap();
        let limiter = Arc::new(RateLimiter::new(vec![Limit {
            count: 1000,
            seconds: 1,
        }]));
        RiotClient::new(&cfg, limiter).with_bases(server.uri(), server.uri())
    }

    async fn mock(server: &MockServer, at: &str, status: u16, body: Value) {
        Mock::given(method("GET"))
            .and(path_regex(at))
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .mount(server)
            .await;
    }

    /// Every listed Riot ID is `puuid-a`, who has one game.
    async fn riot_with_one_game(duration: u32) -> MockServer {
        let server = MockServer::start().await;
        let account = json!({"puuid": "puuid-a", "gameName": "A", "tagLine": "EU"});
        mock(
            &server,
            "by-riot-id/(Alpha%20Smurf/EU|Gamma/EUW)$",
            200,
            account,
        )
        .await;
        mock(&server, "/ids$", 200, json!(["EUW1_1"])).await;
        mock(&server, "/matches/EUW1_1$", 200, game(duration)).await;
        server
    }

    /// Steps until there is nothing left to do; returns the calls made.
    async fn drain(
        c: &mut Collector,
        riot: &RiotClient,
        repo: &Repo,
        roster: &Roster,
        now: i64,
    ) -> usize {
        for calls in 0..50 {
            if c.step(riot, repo, roster, Region::Euw, now).await == Step::Idle {
                return calls;
            }
        }
        panic!("never idle");
    }

    fn ladder(repo: &Repo, puuid: &str) {
        let row = crate::db::LadderRow {
            puuid: puuid.into(),
            tier: Tier::Master,
            lp: 10,
            wins: 1,
            losses: 1,
        };
        repo.replace_ladder_tier(LadderQueue::Solo, Tier::Master, &[row], NOW, 0)
            .unwrap();
    }

    fn shown(repo: &Repo, roster: &Roster) -> Vec<ProBuild> {
        builds(&[(Region::Euw, repo)], roster, 103, None, 10).unwrap()
    }

    #[test]
    fn the_shipped_lists_are_read_and_credited() {
        let confirmed = Roster::embedded(false);
        assert!(confirmed.accounts.len() > 200);
        assert!(confirmed.accounts.iter().all(|a| !a.probable));
        let all = Roster::embedded(true);
        let guessed = all.accounts.iter().filter(|a| a.probable).count();
        assert!(guessed > 500, "{guessed}");
        assert_eq!(all.accounts.len(), confirmed.accounts.len() + guessed);
        assert_eq!(all.source.name, "Leaguepedia");
        assert_eq!(all.source.license, "CC BY-SA 3.0");
        assert!(all.source.license_url.contains("by-sa/3.0"));
        assert_eq!(all.source.fetched, "2026-12-23");
    }

    #[tokio::test]
    async fn an_account_is_resolved_once_and_its_games_kept() {
        let server = riot_with_one_game(1800).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        // Resolve, list, one game. The Korean account is not this region's.
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 3);
        // Nothing to ask a minute later; a list only after three hours.
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW + 60_000).await, 0);
        let later = NOW + 4 * 3_600_000;
        assert_eq!(drain(&mut c, &riot, &repo, &roster, later).await, 1);

        let got = shown(&repo, &roster);
        assert_eq!(got.len(), 1);
        let g = &got[0];
        assert_eq!((g.player.as_str(), g.team.as_str()), ("Alpha", "Team A"));
        assert_eq!(
            (g.region, g.probable, g.role, g.opponent_champion_id),
            (Region::Euw, false, Some(Role::Mid), Some(238))
        );
        assert_eq!((g.win, g.kills, g.deaths, g.assists), (true, 7, 2, 9));
        assert_eq!(g.perk_ids, [8112, 8139, 8210]);
        assert_eq!(g.shard_ids, [5008, 5010, 5001]);
        assert_eq!(g.spells, [4, 14]);
        assert_eq!((g.items.clone(), g.trinket), (vec![3089, 3020], Some(3364)));
        assert_eq!(g.patch, "26.14");
        let sources = [(Region::Euw, &repo)];
        let top = builds(&sources, &roster, 103, Some(Role::Top), 10).unwrap();
        assert!(top.is_empty());
        assert!(builds(&sources, &roster, 238, None, 10).unwrap().is_empty());

        let listed = list(&sources, &roster).unwrap();
        let alpha = listed.players.iter().find(|p| p.player == "Alpha").unwrap();
        assert_eq!((alpha.games, alpha.regions.clone()), (1, vec![Region::Euw]));
        assert_eq!(listed.players.len(), 2);
        // No identifier of anyone leaves.
        let wire = serde_json::to_string(&(got, listed)).unwrap();
        assert!(
            !wire.contains("puuid") && !wire.contains("other-"),
            "{wire}"
        );
    }

    #[tokio::test]
    async fn a_remake_is_remembered_but_not_shown() {
        let server = riot_with_one_game(200).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 3);
        let later = NOW + 4 * 3_600_000;
        assert_eq!(drain(&mut c, &riot, &repo, &roster, later).await, 1);
        assert!(shown(&repo, &roster).is_empty());
    }

    #[tokio::test]
    async fn an_unknown_riot_id_is_set_aside_for_a_week() {
        let server = MockServer::start().await;
        mock(&server, "by-riot-id", 404, json!({})).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 1);
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW + 6 * DAY).await, 0);
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW + 8 * DAY).await, 1);
    }

    #[tokio::test]
    async fn a_guessed_account_waits_for_the_ladder_and_needs_to_be_master() {
        let server = riot_with_one_game(1800).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), guessed());
        // No ladder yet: nothing can be judged, so nothing is asked.
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 0);
        // Found, but not in the ladder: set aside, and for a month.
        ladder(&repo, "someone-else");
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 1);
        assert!(shown(&repo, &roster).is_empty());
        assert_eq!(
            drain(&mut c, &riot, &repo, &roster, NOW + 29 * DAY).await,
            0
        );
        // A month later they are Master: kept, and said to be a guess.
        ladder(&repo, "puuid-a");
        assert_eq!(
            drain(&mut c, &riot, &repo, &roster, NOW + 31 * DAY).await,
            3
        );
        assert!(shown(&repo, &roster)[0].probable);
        let listed = list(&[(Region::Euw, &repo)], &roster).unwrap();
        assert!(listed.players[0].probable);
    }

    #[tokio::test]
    async fn a_failing_riot_is_said_and_nothing_is_concluded() {
        let server = MockServer::start().await;
        mock(&server, "by-riot-id", 403, json!({})).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        for _ in 0..2 {
            let step = c.step(&riot, &repo, &roster, Region::Euw, NOW).await;
            assert_eq!(step, Step::Failed);
        }
    }

    #[tokio::test]
    async fn a_forgotten_player_is_erased_never_fetched_again_and_not_listed() {
        let server = riot_with_one_game(1800).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        drain(&mut c, &riot, &repo, &roster, NOW).await;
        repo.forget_puuid("puuid-a").unwrap();
        assert!(shown(&repo, &roster).is_empty());
        // Left alone at once, and not named meanwhile.
        let listed = list(&[(Region::Euw, &repo)], &roster).unwrap();
        assert!(listed.players.iter().all(|p| p.player != "Alpha"));
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 0);
        assert_eq!(
            drain(&mut c, &riot, &repo, &roster, NOW + 40 * DAY).await,
            0
        );
        let listed = list(&[(Region::Euw, &repo)], &roster).unwrap();
        assert!(listed.players.iter().all(|p| p.player != "Alpha"));
    }

    #[tokio::test]
    async fn removed_accounts_and_old_games_are_dropped() {
        let server = riot_with_one_game(1800).await;
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let (mut c, roster) = (Collector::default(), roster());
        drain(&mut c, &riot, &repo, &roster, NOW).await;
        prune(&repo, &roster, Region::Euw, NOW + 29 * DAY);
        assert_eq!(shown(&repo, &roster).len(), 1);
        prune(&repo, &roster, Region::Euw, NOW + 31 * DAY);
        assert!(shown(&repo, &roster).is_empty());
        prune(&repo, &Roster::default(), Region::Euw, NOW);
        assert_eq!(drain(&mut c, &riot, &repo, &roster, NOW).await, 3);
    }

    #[tokio::test]
    async fn an_account_in_error_does_not_hold_the_others_back() {
        let server = MockServer::start().await;
        for name in ["One", "Two"] {
            let account = json!({"puuid": format!("puuid-{name}"), "gameName": name});
            mock(&server, &format!("by-riot-id/{name}/EU$"), 200, account).await;
        }
        mock(&server, "by-riot-id/Broken/EU$", 500, json!({})).await;
        mock(&server, "puuid-One/ids$", 400, json!({})).await;
        mock(&server, "puuid-Two/ids$", 200, json!([])).await;
        let listed: Vec<Value> = ["Broken", "One", "Two"]
            .iter()
            .map(|n| json!({"player": n, "region": "euw", "gameName": n, "tagLine": "EU"}))
            .collect();
        let roster = Roster::parse(&file(json!(listed))).unwrap();
        let (riot, repo) = (riot(&server).await, Repo::open(":memory:").unwrap());
        let mut c = Collector::default();
        for i in 0..8 {
            c.step(&riot, &repo, &roster, Region::Euw, NOW + i * 1000)
                .await;
        }
        let two = repo
            .pro_accounts()
            .unwrap()
            .into_iter()
            .find(|a| a.name == "two")
            .expect("resolved");
        assert!(two.polled_at_ms > 0);
    }
}
