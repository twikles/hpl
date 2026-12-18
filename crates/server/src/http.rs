use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use axum::extract::{Path, Query, Request, State};
use axum::http::StatusCode;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    Bracket, ChampionStats, CrawlerInfo, CrawlerStatus, HistoryPage, LpHistory, MetaResponse,
    PlayerProfile, RiotId, Role, Tier, TierRange, API_KEY_HEADER, BRACKETS, HISTORY_PAGE_DEFAULT,
    HISTORY_PAGE_MAX,
};
use serde_json::json;

use crate::aggregate::{aggregate, AggContext};
use crate::config::Config;
use crate::db::{DbError, Repo};
use crate::ddragon::DDragon;
use crate::player::service::{PlayerError, PlayerQueries};

const CACHE_TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("bad request")]
    BadRequest,
    #[error("unauthorized")]
    Unauthorized,
    #[error("current patch unavailable")]
    Unavailable,
    #[error("database: {0}")]
    Db(#[from] DbError),
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            ApiError::BadRequest => (StatusCode::BAD_REQUEST, "bad_request"),
            ApiError::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            ApiError::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "unavailable"),
            ApiError::Db(e) => {
                tracing::error!("database error: {e}");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
        };
        (status, Json(json!({ "error": code }))).into_response()
    }
}

fn patch_key(p: &str) -> Option<(u32, u32)> {
    let (a, b) = p.split_once('.')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Newest known patch older than `current`.
fn previous_patch(current: &str, known: &[String]) -> Option<String> {
    let cur = patch_key(current)?;
    known
        .iter()
        .filter(|p| patch_key(p).is_some_and(|k| k < cur))
        .max_by_key(|p| patch_key(p))
        .cloned()
}

type CacheKey = (String, u32, Role, TierRange);

pub struct StatsService {
    repo: Arc<Repo>,
    ddragon: Arc<DDragon>,
    min_games: u32,
    cache: Mutex<HashMap<CacheKey, (Instant, ChampionStats)>>,
}

impl StatsService {
    pub fn new(repo: Arc<Repo>, ddragon: Arc<DDragon>, min_games: u32) -> Self {
        Self {
            repo,
            ddragon,
            min_games,
            cache: Mutex::new(HashMap::new()),
        }
    }

    fn cached(&self, key: &CacheKey) -> Option<ChampionStats> {
        let cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        cache
            .get(key)
            .filter(|(at, _)| at.elapsed() < CACHE_TTL)
            .map(|(_, s)| s.clone())
    }

    pub async fn get(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
    ) -> Result<Option<ChampionStats>, ApiError> {
        let current = self
            .ddragon
            .current_patch()
            .await
            .map_err(|_| ApiError::Unavailable)?;
        if current.is_empty() {
            return Err(ApiError::Unavailable);
        }
        let previous = previous_patch(&current, &self.repo.patches()?);

        let role = match role {
            Some(r) => r,
            None => {
                let mut found = self.repo.most_played_role(&current, champion_id, bracket)?;
                if found.is_none() {
                    if let Some(prev) = &previous {
                        found = self.repo.most_played_role(prev, champion_id, bracket)?;
                    }
                }
                match found {
                    Some(r) => r,
                    None => return Ok(None),
                }
            }
        };

        let key = (current.clone(), champion_id, role, bracket);
        if let Some(hit) = self.cached(&key) {
            return Ok(Some(hit));
        }

        let mut patch = current;
        let mut from_previous = false;
        let mut rows = self
            .repo
            .builds_for(&patch, champion_id, Some(role), bracket)?;
        if rows.len() < self.min_games as usize {
            if let Some(prev) = previous {
                let prev_rows = self
                    .repo
                    .builds_for(&prev, champion_id, Some(role), bracket)?;
                if prev_rows.len() > rows.len() {
                    rows = prev_rows;
                    patch = prev;
                    from_previous = true;
                }
            }
        }
        let ctx = AggContext {
            champion_id,
            role,
            from_previous_patch: from_previous,
            bracket,
            min_games: self.min_games,
            match_count: self.repo.match_count(&patch, bracket)?,
            ban_count: self.repo.ban_count(&patch, champion_id, bracket)?,
            patch,
        };
        let Some(stats) = aggregate(&rows, &ctx) else {
            return Ok(None);
        };
        self.cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key, (Instant::now(), stats.clone()));
        Ok(Some(stats))
    }
}

#[derive(Clone)]
pub struct AppDeps {
    pub stats: Arc<StatsService>,
    pub repo: Arc<Repo>,
    pub ddragon: Arc<DDragon>,
    pub crawler_status: Arc<RwLock<CrawlerStatus>>,
    pub cfg: Arc<Config>,
    pub players: Arc<dyn PlayerQueries>,
}

pub fn router(deps: AppDeps) -> Router {
    let v1 = Router::new()
        .route("/meta", get(meta))
        .route("/stats/{champion_id}", get(stats))
        .route("/profile/{game_name}/{tag_line}", get(profile))
        .route("/history/{puuid}", get(history))
        .route("/lp/{puuid}", get(lp))
        .route_layer(middleware::from_fn_with_state(deps.clone(), require_key));
    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .nest("/v1", v1)
        .with_state(deps)
}

async fn require_key(
    State(deps): State<AppDeps>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if !deps.cfg.access_keys.is_empty() {
        let ok = req
            .headers()
            .get(API_KEY_HEADER)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|k| deps.cfg.access_keys.iter().any(|a| a == k));
        if !ok {
            return Err(ApiError::Unauthorized);
        }
    }
    Ok(next.run(req).await)
}

async fn stats(
    State(deps): State<AppDeps>,
    Path(champion_id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionStats>, Response> {
    let champion_id: u32 = champion_id
        .parse()
        .map_err(|_| ApiError::BadRequest.into_response())?;
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| ApiError::BadRequest.into_response())?,
        ),
    };
    // Minimum rank bracket; absent = DIAMOND, what every server served before
    // the brackets existed (apps installed earlier send no `tier`).
    let min = match q.get("tier") {
        None => Bracket::Diamond,
        Some(t) => Bracket::parse(t).ok_or_else(|| ApiError::BadRequest.into_response())?,
    };
    // Optional highest tier included (`max=GOLD`); absent = no upper bound.
    let max = match q.get("max") {
        None => None,
        Some(t) => match Tier::from_riot(t) {
            Some(t) if t >= min.min_tier() => Some(t),
            _ => return Err(ApiError::BadRequest.into_response()),
        },
    };
    let bracket = TierRange { min, max };
    match deps.stats.get(champion_id, role, bracket).await {
        Ok(Some(s)) => Ok(Json(s)),
        Ok(None) => {
            Err((StatusCode::NOT_FOUND, Json(json!({ "error": "no_data" }))).into_response())
        }
        Err(e) => Err(e.into_response()),
    }
}

/// `{"error": code, "message": French text}` with `status`.
fn error_with_message(status: StatusCode, code: &str, message: String) -> Response {
    (status, Json(json!({ "error": code, "message": message }))).into_response()
}

fn player_error(e: PlayerError, riot_id: Option<&RiotId>) -> Response {
    match e {
        PlayerError::NotFound => error_with_message(
            StatusCode::NOT_FOUND,
            "not_found",
            match riot_id {
                Some(id) => format!("Joueur introuvable : {id}"),
                None => "Joueur introuvable".to_string(),
            },
        ),
        PlayerError::RateLimited => error_with_message(
            StatusCode::SERVICE_UNAVAILABLE,
            "rate_limited",
            "Quota de l'API Riot atteint, réessayez dans un instant.".to_string(),
        ),
        PlayerError::Riot(e) => {
            tracing::warn!("API Riot : {}", crate::error_chain(&e));
            error_with_message(
                StatusCode::BAD_GATEWAY,
                "riot_unavailable",
                "L'API Riot ne répond pas, réessayez plus tard.".to_string(),
            )
        }
        PlayerError::Db(e) => ApiError::Db(e).into_response(),
    }
}

fn bad_request(message: &str) -> Response {
    error_with_message(StatusCode::BAD_REQUEST, "bad_request", message.to_string())
}

/// A puuid as Riot issues them (78 characters of base64url).
fn valid_puuid(p: &str) -> bool {
    (1..=100).contains(&p.len())
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn profile(
    State(deps): State<AppDeps>,
    Path((game_name, tag_line)): Path<(String, String)>,
) -> Result<Json<PlayerProfile>, Response> {
    let id = RiotId::parse(&format!("{game_name}#{tag_line}"))
        .ok_or_else(|| bad_request("Riot ID invalide (attendu : Nom#TAG)."))?;
    deps.players
        .profile(&id.game_name, &id.tag_line)
        .await
        .map(Json)
        .map_err(|e| player_error(e, Some(&id)))
}

async fn history(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<HistoryPage>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let number = |key: &str, default: u32| match q.get(key) {
        None => Ok(default),
        Some(v) => v
            .parse::<u32>()
            .map_err(|_| bad_request("Paramètres start/count invalides.")),
    };
    let start = number("start", 0)?;
    let count = number("count", HISTORY_PAGE_DEFAULT)?.clamp(1, HISTORY_PAGE_MAX);
    if start > 1000 {
        return Err(bad_request("Paramètres start/count invalides."));
    }
    deps.players
        .history(&puuid, start, count)
        .await
        .map(Json)
        .map_err(|e| player_error(e, None))
}

async fn lp(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<LpHistory>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    deps.players
        .lp(&puuid)
        .map(Json)
        .map_err(|e| player_error(e, None))
}

async fn meta(State(deps): State<AppDeps>) -> Result<Json<MetaResponse>, ApiError> {
    let patch = match deps.ddragon.current_patch().await {
        Ok(p) if !p.is_empty() => p,
        _ => deps.repo.patches()?.into_iter().next().unwrap_or_default(),
    };
    let status = *deps
        .crawler_status
        .read()
        .unwrap_or_else(|e| e.into_inner());
    let by_tier = deps.repo.match_counts_by_tier(&patch)?;
    let bracket_matches = BRACKETS
        .iter()
        .map(|b| {
            let n = by_tier
                .iter()
                .enumerate()
                .filter(|(rank, _)| {
                    u8::try_from(*rank)
                        .ok()
                        .and_then(Tier::from_rank)
                        .is_some_and(|t| b.contains(t))
                })
                .map(|(_, n)| n)
                .sum();
            (*b, n)
        })
        .collect();
    Ok(Json(MetaResponse {
        total_matches: deps.repo.match_count(&patch, Bracket::All)?,
        bracket_matches,
        patch,
        region: deps.cfg.platform.clone(),
        crawler: CrawlerInfo {
            status,
            last_match_at: deps.repo.last_match_at()?.map(rfc3339_from_millis),
        },
    }))
}

/// UTC "YYYY-MM-DDTHH:MM:SSZ" from epoch milliseconds.
fn rfc3339_from_millis(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Civil-from-days (H. Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_epoch_millis() {
        assert_eq!(rfc3339_from_millis(0), "1970-01-01T00:00:00Z");
        assert_eq!(
            rfc3339_from_millis(1_700_000_000_000),
            "2023-11-14T22:13:20Z"
        );
    }

    #[test]
    fn previous_patch_is_newest_older() {
        let known: Vec<String> = ["26.10", "26.9", "26.2", "25.24"].map(String::from).into();
        assert_eq!(previous_patch("26.10", &known).as_deref(), Some("26.9"));
        assert_eq!(previous_patch("25.24", &known), None);
    }
}
