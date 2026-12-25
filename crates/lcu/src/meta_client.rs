//! HTTP client for the hpl-server's meta routes: `GET /v1/home?tier=&max=` and
//! `GET /v1/tierlist?role=&tier=&max=&patch=`. Same address and access key as
//! the stats ([`StatsClient`](crate::StatsClient)), read on every request.
//!
//! Errors reuse [`ProfileErrorKind`] (unreachable, unauthorized, timeout,
//! server...); a `400` (a filter the server does not know) is a `Server` error.

use crate::region;
use hpl_shared::{
    BanSuggestions, Bracket, ChampionDetails, ChampionPlayers, ChampionRotation, ChampionSouls,
    ChampionStats, ChampionSynergies, ChampionTrend, CountersResponse, DeviceList, DeviceState,
    DuoResponse, GameMode, HomeResponse, LadderResponse, LiveDetails, LiveGame, LiveTags,
    LoadingScreen, MatchupsResponse, ModeChampionStats, ModeTierList, PatchChanges, ProBuilds,
    ProList, ProfileErrorKind, RankAverages, Region, Role, SeasonImport, SeasonStats, Settings,
    StudioMetric, StudioOverview, StudioResponse, Tier, TierListResponse, API_KEY_HEADER,
};
use serde::de::DeserializeOwned;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::etags::{decode, etag_of, Etags};
use crate::profile_client::{kind_for, transport_kind};
use crate::stats_client::normalize_server_url;
use reqwest::header::IF_NONE_MATCH;

/// Both routes are database reads (cached 10 minutes by the server).
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
// Serveur public derrière un relais : la connexion (TCP + TLS, plusieurs
// adresses essayées à tour de rôle) demande plus que sur un réseau local.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);

pub struct MetaClient {
    http: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
    etags: Etags,
}

/// A puuid as Riot issues them (base64url, at most 100 characters). Anything
/// else (`..`, `/`, `?`...) never reaches the URL.
fn valid_puuid(p: &str) -> bool {
    (1..=100).contains(&p.len())
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Filters of the champion routes, checked before anything is sent: a
/// champion id above 0, a known role / bracket / highest tier. Anything else
/// is refused (`InvalidRiotId`, the kind used for a malformed identifier).
fn champion_filters(
    champion_id: u32,
    role: Option<&str>,
    tier: Option<&str>,
    max: Option<&str>,
) -> Result<(), ProfileErrorKind> {
    fn set(v: Option<&str>) -> Option<&str> {
        v.map(str::trim).filter(|v| !v.is_empty())
    }
    let role_ok = set(role).is_none_or(|r| {
        serde_json::from_value::<Role>(serde_json::Value::String(r.to_string())).is_ok()
    });
    let tier_ok = set(tier).is_none_or(|t| Bracket::parse(t).is_some());
    let max_ok = set(max).is_none_or(|t| Tier::from_riot(t).is_some());
    if champion_id == 0 || !(role_ok && tier_ok && max_ok) {
        return Err(ProfileErrorKind::InvalidRiotId);
    }
    Ok(())
}

impl MetaClient {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self {
        Self::with_timeout(settings, REQUEST_TIMEOUT)
    }

    /// Same, with a custom total timeout (tests).
    pub fn with_timeout(settings: Arc<RwLock<Settings>>, timeout: Duration) -> Self {
        let http = reqwest::Client::builder()
            .default_headers(crate::device::headers())
            .timeout(timeout)
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .unwrap_or_else(|e| {
                tracing::error!("failed to build meta http client: {e}");
                reqwest::Client::default()
            });
        Self {
            http,
            settings,
            etags: Etags::default(),
        }
    }

    /// `base` + path segments + the query pairs that are set (percent-encoded).
    fn url(
        &self,
        segments: &[&str],
        query: &[(&str, Option<&str>)],
        asked: Option<Region>,
    ) -> Option<(reqwest::Url, String, Region)> {
        let (base, key, region) = {
            let s = self.settings.read().unwrap_or_else(|e| e.into_inner());
            (
                normalize_server_url(&s.server_url),
                s.access_key.clone(),
                asked.unwrap_or(s.region),
            )
        };
        let mut url = reqwest::Url::parse(&base).ok()?;
        url.path_segments_mut()
            .ok()?
            .pop_if_empty()
            .extend(segments);
        {
            let mut pairs = url.query_pairs_mut();
            for (name, value) in query {
                if let Some(v) = value.map(str::trim).filter(|v| !v.is_empty()) {
                    pairs.append_pair(name, v);
                }
            }
        }
        if url.query() == Some("") {
            url.set_query(None);
        }
        region::ask(&mut url, region);
        Some((url, key, region))
    }

    async fn get<T: DeserializeOwned>(
        &self,
        segments: &[&str],
        query: &[(&str, Option<&str>)],
    ) -> Result<T, ProfileErrorKind> {
        self.send(reqwest::Method::GET, segments, query).await
    }

    async fn send<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        segments: &[&str],
        query: &[(&str, Option<&str>)],
    ) -> Result<T, ProfileErrorKind> {
        self.send_in(None, method, segments, query).await
    }

    /// [`Self::send`] in `asked` region, whatever the settings say.
    async fn send_in<T: DeserializeOwned>(
        &self,
        asked: Option<Region>,
        method: reqwest::Method,
        segments: &[&str],
        query: &[(&str, Option<&str>)],
    ) -> Result<T, ProfileErrorKind> {
        let (url, key, region) = self
            .url(segments, query, asked)
            .ok_or(ProfileErrorKind::Unreachable)?;
        let read = method == reqwest::Method::GET;
        let address = url.to_string();
        let kept = self.etags.get(&address).filter(|_| read);
        let mut req = self.http.request(method, url);
        if !key.is_empty() {
            req = req.header(API_KEY_HEADER, key);
        }
        if let Some(kept) = &kept {
            req = req.header(IF_NONE_MATCH, &kept.tag);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::debug!("meta request failed: {e}");
            transport_kind(&e)
        })?;
        let status = resp.status();
        if !region::honoured(region, status, resp.headers()) {
            return Err(ProfileErrorKind::Server);
        }
        if let (reqwest::StatusCode::NOT_MODIFIED, Some(kept)) = (status, &kept) {
            return decode(&kept.body);
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            // « Aucune donnée » pour ce champion : un introuvable pour l'UI.
            if status.as_u16() == 404 && body.contains("\"no_data\"") {
                return Err(ProfileErrorKind::NotFound);
            }
            // « Pas en partie » (404 `not_in_game`) : pour l'UI, c'est un introuvable.
            if status.as_u16() == 404 && body.contains("\"not_in_game\"") {
                return Err(ProfileErrorKind::NotFound);
            }
            // These routes have no 404 of their own: a server older than them.
            if status.as_u16() == 404
                && matches!(
                    segments,
                    ["v1", "studio" | "otps"]
                        | ["v1", "studio", "overview"]
                        | ["v1", "champion", _, "players"]
                        | ["v1", "modes", _, "tierlist"]
                        | ["v1", "modes", _, "champion", _]
                        | ["v1", "live", _, "loading"]
                        | ["v1", "bans"]
                        | ["v1", "pros"]
                        | ["v1", "pros", "builds", _]
                )
            {
                return Err(ProfileErrorKind::NotFound);
            }
            return Err(match kind_for(status.as_u16(), &body) {
                ProfileErrorKind::InvalidRiotId => ProfileErrorKind::Server,
                other => other,
            });
        }
        let tag = etag_of(&resp);
        let body = resp.bytes().await.map_err(|e| {
            tracing::warn!("meta body could not be read: {e}");
            if e.is_timeout() {
                ProfileErrorKind::Timeout
            } else {
                ProfileErrorKind::Server
            }
        })?;
        let value = decode(&body)?;
        if read {
            self.etags.put(&address, tag, &body);
        }
        Ok(value)
    }

    /// Where this PC stands with the server's device gate; `NotFound` on an
    /// older server.
    pub async fn device(&self) -> Result<DeviceState, ProfileErrorKind> {
        self.send_in(
            Some(Region::Euw),
            reqwest::Method::GET,
            &["v1", "device"],
            &[],
        )
        .await
    }

    /// The devices known, for the administrator's PC only.
    pub async fn devices(&self) -> Result<DeviceList, ProfileErrorKind> {
        self.send_in(
            Some(Region::Euw),
            reqwest::Method::GET,
            &["v1", "devices"],
            &[],
        )
        .await
    }

    /// Approves or revokes the device shown as `code`; the new list.
    pub async fn set_device(
        &self,
        code: &str,
        approve: bool,
    ) -> Result<DeviceList, ProfileErrorKind> {
        if code.is_empty() || !code.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        let action = if approve { "approve" } else { "revoke" };
        self.send_in(
            Some(Region::Euw),
            reqwest::Method::POST,
            &["v1", "devices", code, action],
            &[],
        )
        .await
    }

    /// Ban suggestions for `roles` (all lanes when empty); `NotFound` on an
    /// older server.
    pub async fn bans(
        &self,
        roles: &[Role],
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<BanSuggestions, ProfileErrorKind> {
        // Same checks as the champion calls; the champion itself is not used.
        champion_filters(1, None, tier, max)?;
        let roles: Vec<String> = roles
            .iter()
            .filter_map(|r| serde_json::to_value(r).ok()?.as_str().map(str::to_string))
            .collect();
        let roles = roles.join(",");
        let roles = (!roles.is_empty()).then_some(roles.as_str());
        self.get(
            &["v1", "bans"],
            &[("roles", roles), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// The listed pro players (`GET /v1/pros`); `NotFound` on an older server.
    pub async fn pros(&self) -> Result<ProList, ProfileErrorKind> {
        self.get(&["v1", "pros"], &[]).await
    }

    /// Pro players' games on a champion (`GET /v1/pros/builds/{id}`), both
    /// regions unless `from` names one.
    pub async fn pro_builds(
        &self,
        champion_id: u32,
        role: Option<&str>,
        from: Option<&str>,
    ) -> Result<ProBuilds, ProfileErrorKind> {
        champion_filters(champion_id, role, None, None)?;
        if from
            .filter(|f| !f.is_empty())
            .is_some_and(|f| Region::parse(f).is_none())
        {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        let id = champion_id.to_string();
        self.get(
            &["v1", "pros", "builds", &id],
            &[("role", role), ("from", from)],
        )
        .await
    }

    /// Sends a problem report (`POST /v1/reports`).
    pub async fn send_report(&self, report: &hpl_shared::Report) -> Result<(), ProfileErrorKind> {
        let (url, key, _) = self
            .url(&["v1", "reports"], &[], Some(Region::Euw))
            .ok_or(ProfileErrorKind::Unreachable)?;
        let mut req = self.http.post(url).json(report);
        if !key.is_empty() {
            req = req.header(API_KEY_HEADER, key);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::debug!("report not sent: {e}");
            transport_kind(&e)
        })?;
        let status = resp.status();
        if status.is_success() {
            return Ok(());
        }
        // A server older than this route.
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(ProfileErrorKind::NotFound);
        }
        let body = resp.text().await.unwrap_or_default();
        Err(kind_for(status.as_u16(), &body))
    }

    /// Everything the home screen needs, in one call. `tier` is a bracket
    /// (`GOLD`, `ALL`...), `max` the highest tier included; both optional.
    pub async fn home(
        &self,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<HomeResponse, ProfileErrorKind> {
        self.get(&["v1", "home"], &[("tier", tier), ("max", max)])
            .await
    }

    /// Asks the server to import the player's whole season in the background
    /// and to keep it up to date; returns where the import stands.
    pub async fn request_season_import(
        &self,
        puuid: &str,
    ) -> Result<SeasonImport, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.send(
            reqwest::Method::POST,
            &["v1", "season", puuid, "import"],
            &[],
        )
        .await
    }

    /// Stops the server following this player and drops its games.
    pub async fn cancel_season_import(
        &self,
        puuid: &str,
    ) -> Result<SeasonImport, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.send(
            reqwest::Method::DELETE,
            &["v1", "season", puuid, "import"],
            &[],
        )
        .await
    }

    /// Champions, roles, record and KDA over the games imported so far, with
    /// the import's progress; `queue` is a match-v5 queue id.
    pub async fn season_stats(
        &self,
        puuid: &str,
        queue: Option<u32>,
    ) -> Result<SeasonStats, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        let queue = queue.map(|q| q.to_string());
        self.get(&["v1", "season", puuid], &[("queue", queue.as_deref())])
            .await
    }

    /// The player's game in progress. `NotFound` when the player is not in a game.
    pub async fn live_game(&self, puuid: &str) -> Result<LiveGame, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "live", puuid], &[]).await
    }

    /// Same for a friend-list check: the server may answer from a
    /// two-minute cache (an older server ignores the flag).
    pub async fn friend_live_game(&self, puuid: &str) -> Result<LiveGame, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "live", puuid], &[("presence", Some("true"))])
            .await
    }

    /// Rank and mastery of the ten players of that game (the server caps its
    /// Riot calls; `partial` tells when some are missing).
    pub async fn live_players(&self, puuid: &str) -> Result<LiveDetails, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "live", puuid, "players"], &[]).await
    }

    /// Tags of the players of that game, from the server's stored matches.
    /// `NotFound` on an older server.
    pub async fn live_tags(&self, puuid: &str) -> Result<LiveTags, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "live", puuid, "tags"], &[]).await
    }

    /// Loading screen of the player's game. `NotFound` when the player is not
    /// in a game, or on an older server.
    pub async fn loading_screen(&self, puuid: &str) -> Result<LoadingScreen, ProfileErrorKind> {
        if !valid_puuid(puuid) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "live", puuid, "loading"], &[]).await
    }

    /// The tier list; every filter is optional (server defaults apply).
    pub async fn tierlist(
        &self,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
        patch: Option<&str>,
        off_meta: bool,
        days: Option<u32>,
    ) -> Result<TierListResponse, ProfileErrorKind> {
        let days = days.map(|d| d.to_string());
        self.get(
            &["v1", "tierlist"],
            &[
                ("role", role),
                ("tier", tier),
                ("max", max),
                ("patch", patch),
                ("offmeta", off_meta.then_some("1")),
                ("splus", Some("1")),
                ("days", days.as_deref()),
            ],
        )
        .await
    }

    /// Challenger / Grandmaster / Master ladder of a queue (`solo` or `flex`),
    /// served from the server's cache. Every filter is optional.
    pub async fn leaderboard(
        &self,
        queue: Option<&str>,
        role: Option<&str>,
        region: Option<&str>,
        pro: bool,
    ) -> Result<LadderResponse, ProfileErrorKind> {
        // Korea is added to the address by `region::ask`; EUW is named as asked,
        // the server's default anyway.
        let asked = region.and_then(Region::parse);
        self.send_in(
            asked,
            reqwest::Method::GET,
            &["v1", "leaderboard"],
            &[
                ("queue", queue),
                ("role", role),
                ("region", region.filter(|_| asked != Some(Region::Kr))),
                ("pro", pro.then_some("1")),
            ],
        )
        .await
    }

    /// One champion's stats (`GET /v1/stats/{id}`): the same answer the
    /// selection screen gets. `NotFound` when the server has no data for it.
    /// `vs` is the lane opponent: the build comes back marked `versus` when the
    /// server has enough games against him (a `role` is needed for it).
    pub async fn champion_stats(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
        vs: Option<u32>,
    ) -> Result<ChampionStats, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        let vs = vs.filter(|&v| v != 0).map(|v| v.to_string());
        self.get(
            &["v1", "stats", &id],
            &[
                ("role", role),
                ("tier", tier),
                ("max", max),
                ("vs", vs.as_deref()),
            ],
        )
        .await
    }

    /// A champion's curve over the patches (`GET /v1/champion/{id}/patches`).
    pub async fn champion_patches(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<ChampionTrend, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "patches"],
            &[("role", role), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// A champion's build tables (`GET /v1/champion/{id}/details`).
    pub async fn champion_details(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<ChampionDetails, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "details"],
            &[("role", role), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// A champion's wins by dragon soul (`GET /v1/champion/{id}/souls`).
    pub async fn champion_souls(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<ChampionSouls, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "souls"],
            &[("role", role), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// The apex players of a champion (`GET /v1/champion/{id}/players`);
    /// `NotFound` on an older server.
    pub async fn champion_players(
        &self,
        champion_id: u32,
        limit: Option<u32>,
    ) -> Result<ChampionPlayers, ProfileErrorKind> {
        champion_filters(champion_id, None, None, None)?;
        let id = champion_id.to_string();
        let limit = limit.map(|l| l.to_string());
        self.get(
            &["v1", "champion", &id, "players"],
            &[("limit", limit.as_deref())],
        )
        .await
    }

    /// The apex players who mostly play one champion (`GET /v1/otps`).
    pub async fn otps(&self, limit: Option<u32>) -> Result<ChampionPlayers, ProfileErrorKind> {
        let limit = limit.map(|l| l.to_string());
        self.get(&["v1", "otps"], &[("limit", limit.as_deref())])
            .await
    }

    /// The ARAM or Flex tier list (`GET /v1/modes/{mode}/tierlist`);
    /// `NotFound` on an older server.
    pub async fn mode_tier_list(
        &self,
        mode: &str,
        role: Option<&str>,
    ) -> Result<ModeTierList, ProfileErrorKind> {
        if GameMode::parse(mode).is_none() {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        // No champion here: any id passes the champion check.
        champion_filters(1, role, None, None)?;
        self.get(&["v1", "modes", mode, "tierlist"], &[("role", role)])
            .await
    }

    /// A champion in ARAM or Flex (`GET /v1/modes/{mode}/champion/{id}`);
    /// `NotFound` on an older server.
    pub async fn mode_champion(
        &self,
        mode: &str,
        champion_id: u32,
        role: Option<&str>,
    ) -> Result<ModeChampionStats, ProfileErrorKind> {
        if GameMode::parse(mode).is_none() {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        champion_filters(champion_id, role, None, None)?;
        let id = champion_id.to_string();
        self.get(&["v1", "modes", mode, "champion", &id], &[("role", role)])
            .await
    }

    /// A Data Studio metric (`GET /v1/studio`); `NotFound` on an older server.
    pub async fn studio(
        &self,
        metric: &str,
        by: &str,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
        patch: Option<&str>,
    ) -> Result<StudioResponse, ProfileErrorKind> {
        if StudioMetric::parse(metric).is_none() || !matches!(by, "champion" | "tier") {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        // No champion here: any id passes the champion check.
        champion_filters(1, role, tier, max)?;
        self.get(
            &["v1", "studio"],
            &[
                ("metric", Some(metric)),
                ("by", Some(by)),
                ("role", role),
                ("tier", tier),
                ("max", max),
                ("patch", patch),
            ],
        )
        .await
    }

    /// The Data Studio's overview of a patch (`GET /v1/studio/overview`);
    /// `NotFound` on an older server.
    pub async fn studio_overview(
        &self,
        patch: Option<&str>,
    ) -> Result<StudioOverview, ProfileErrorKind> {
        self.get(&["v1", "studio", "overview"], &[("patch", patch)])
            .await
    }

    /// A champion's best allies (`GET /v1/champion/{id}/synergies`).
    pub async fn champion_synergies(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<ChampionSynergies, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "synergies"],
            &[("role", role), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// The figures of given pairs of two allied lanes (`(champion of first,
    /// champion of second)`, 5 at most). A server older than `only=` answers
    /// its usual list: the asked pair may then be missing.
    pub async fn duo_pairs(
        &self,
        first: &str,
        second: &str,
        pairs: &[(u32, u32)],
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<DuoResponse, ProfileErrorKind> {
        champion_filters(1, Some(first), tier, max)?;
        champion_filters(1, Some(second), None, None)?;
        let valid = (1..=5).contains(&pairs.len()) && pairs.iter().all(|&(a, b)| a != 0 && b != 0);
        if first == second || !valid {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        let only: Vec<String> = pairs.iter().map(|(a, b)| format!("{a}-{b}")).collect();
        self.get(
            &["v1", "duo"],
            &[
                ("first", Some(first)),
                ("second", Some(second)),
                ("tier", tier),
                ("max", max),
                ("only", Some(&only.join(","))),
            ],
        )
        .await
    }

    /// Pairs of two allied roles (`GET /v1/duo`).
    pub async fn duo(
        &self,
        first: &str,
        second: &str,
        tier: Option<&str>,
        max: Option<&str>,
        patch: Option<&str>,
    ) -> Result<DuoResponse, ProfileErrorKind> {
        // Same checks as the champion routes, on any valid champion id.
        champion_filters(1, Some(first), tier, max)?;
        champion_filters(1, Some(second), None, None)?;
        if first == second {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(
            &["v1", "duo"],
            &[
                ("first", Some(first)),
                ("second", Some(second)),
                ("tier", tier),
                ("max", max),
                ("patch", patch),
            ],
        )
        .await
    }

    /// A champion's lane duels (`GET /v1/champion/{id}/matchups`); `widen`
    /// asks for the duels short of games to be widened step by step.
    pub async fn champion_matchups(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
        widen: bool,
    ) -> Result<MatchupsResponse, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "matchups"],
            &[
                ("role", role),
                ("tier", tier),
                ("max", max),
                ("widen", widen.then_some("1")),
            ],
        )
        .await
    }

    /// Who beats a lane opponent (`GET /v1/champion/{id}/counters`).
    pub async fn champion_counters(
        &self,
        opponent_id: u32,
        role: &str,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<CountersResponse, ProfileErrorKind> {
        champion_filters(opponent_id, Some(role), tier, max)?;
        let id = opponent_id.to_string();
        self.get(
            &["v1", "champion", &id, "counters"],
            &[("role", Some(role)), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// A champion's averages in a role and rank range
    /// (`GET /v1/champion/{id}/averages`).
    pub async fn champion_averages(
        &self,
        champion_id: u32,
        role: Option<&str>,
        tier: Option<&str>,
        max: Option<&str>,
    ) -> Result<RankAverages, ProfileErrorKind> {
        champion_filters(champion_id, role, tier, max)?;
        let id = champion_id.to_string();
        self.get(
            &["v1", "champion", &id, "averages"],
            &[("role", role), ("tier", tier), ("max", max)],
        )
        .await
    }

    /// Free champion rotation (the server calls Riot at most once a day).
    pub async fn rotation(&self) -> Result<ChampionRotation, ProfileErrorKind> {
        self.get(&["v1", "rotation"], &[]).await
    }

    /// What changed between the current patch and the previous one.
    pub async fn patch_changes(&self) -> Result<PatchChanges, ProfileErrorKind> {
        self.get(&["v1", "patch-changes"], &[]).await
    }
}
