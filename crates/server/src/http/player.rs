//! Player routes: profile, match history, LP curve.

use std::collections::HashMap;
use std::time::Duration;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    ChampionMastery, EarlyDeaths, HistoryPage, LpHistory, MatchRanks, MatchTimeline, MetPlayers,
    PlayerPerformance, PlayerProfile, RiotId, HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX,
};
use tokio::sync::Semaphore;

use super::{bad_request, error_with_message, ApiError, AppDeps};
use crate::player::early::ASKED_MAX;
use crate::player::met::met;
use crate::player::service::{PlayerError, PERFORMANCE_DEFAULT, PERFORMANCE_MAX};

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/profile/{game_name}/{tag_line}", get(profile))
        .route("/history/{puuid}", get(history))
        .route("/mastery/{puuid}", get(mastery))
        .route("/lp/{puuid}", get(lp))
        .route("/met/{puuid}", get(met_players))
        .route("/performance/{puuid}", get(performance))
        .route("/match/{match_id}/timeline", get(timeline))
        .route("/early-deaths/{puuid}", get(early_deaths))
        .route("/match/{match_id}/ranks", get(ranks))
}

/// Readings of thousands of stored games at once, at most: the database keeps
/// readers for the other routes.
static SCANS: Semaphore = Semaphore::const_new(2);
/// How long one waits for its turn.
const SCAN_WAIT: Duration = Duration::from_secs(20);

/// Runs such a reading off the async workers, when its turn comes. The turn is
/// held until the end of the work, even if the caller has left.
async fn scan<T, F>(scans: &'static Semaphore, wait: Duration, f: F) -> Result<Json<T>, Response>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, PlayerError> + Send + 'static,
{
    let Ok(Ok(turn)) = tokio::time::timeout(wait, scans.acquire()).await else {
        return Err(super::open::too_many());
    };
    tokio::task::spawn_blocking(move || {
        let _turn = turn;
        f()
    })
    .await
    .map_err(|e| ApiError::Task(e).into_response())?
    .map(Json)
    .map_err(|e| player_error(e, None))
}

fn player_error(e: PlayerError, riot_id: Option<&RiotId>) -> Response {
    match e {
        PlayerError::TooSoon => error_with_message(
            StatusCode::TOO_MANY_REQUESTS,
            "too_soon",
            "Profil actualisé il y a moins d'une minute.".to_string(),
        ),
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
        PlayerError::Join(e) => ApiError::Task(e).into_response(),
    }
}

/// Queues accepted by `queue=` (match-v5 ids): normal draft, solo/duo, blind,
/// flex, ARAM, quickplay, Clash, URF, Arena.
const KNOWN_QUEUES: [u32; 9] = [400, 420, 430, 440, 450, 490, 700, 900, 1700];

/// Optional `queue=` (match-v5 id), restricted to the known queues.
pub(super) fn parse_queue(q: &HashMap<String, String>) -> Result<Option<u32>, Response> {
    match q.get("queue") {
        None => Ok(None),
        Some(v) => match v.parse::<u32>() {
            Ok(n) if KNOWN_QUEUES.contains(&n) => Ok(Some(n)),
            _ => Err(bad_request("Paramètre queue invalide.")),
        },
    }
}

/// A puuid as Riot issues them (78 characters of base64url).
pub(super) fn valid_puuid(p: &str) -> bool {
    (1..=100).contains(&p.len())
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn profile(
    State(deps): State<AppDeps>,
    Path((game_name, tag_line)): Path<(String, String)>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<PlayerProfile>, Response> {
    let id = RiotId::parse(&format!("{game_name}#{tag_line}"))
        .ok_or_else(|| bad_request("Riot ID invalide (attendu : Nom#TAG)."))?;
    // `refresh=1`: the player asked to read again (older apps never send it).
    let read = if q.get("refresh").is_some_and(|v| v == "1") {
        deps.players.refresh_profile(&id.game_name, &id.tag_line)
    } else {
        deps.players.profile(&id.game_name, &id.tag_line)
    };
    read.await.map(Json).map_err(|e| player_error(e, Some(&id)))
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
    let queue = parse_queue(&q)?;
    // A game the app knows just ended; anything unreadable is ignored.
    let expect = q.get("expect").and_then(|v| v.parse::<u64>().ok());
    deps.players
        .history(&puuid, start, count, queue, expect)
        .await
        .map(Json)
        .map_err(|e| player_error(e, None))
}

async fn mastery(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<Vec<ChampionMastery>>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    deps.players
        .mastery(&puuid)
        .await
        .map(Json)
        .map_err(|e| player_error(e, None))
}

async fn performance(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<PlayerPerformance>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let queue = parse_queue(&q)?;
    let count = match q.get("count") {
        None => PERFORMANCE_DEFAULT,
        Some(v) => match v.parse::<u32>() {
            Ok(n) if (1..=PERFORMANCE_MAX).contains(&n) => n,
            _ => return Err(bad_request("Paramètre count invalide.")),
        },
    };
    let players = deps.players.clone();
    scan(&SCANS, SCAN_WAIT, move || {
        players.performance(&puuid, queue, count)
    })
    .await
}

/// A match-v5 id (`EUW1_1234567890`).
fn valid_match_id(id: &str) -> bool {
    (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn no_match(message: &str) -> Response {
    error_with_message(StatusCode::NOT_FOUND, "not_found", message.to_string())
}

async fn timeline(
    State(deps): State<AppDeps>,
    Path(match_id): Path<String>,
) -> Result<Json<MatchTimeline>, Response> {
    if !valid_match_id(&match_id) {
        return Err(bad_request("Identifiant de partie invalide."));
    }
    deps.players
        .match_timeline(&match_id)
        .await
        .map(Json)
        .map_err(|e| match e {
            PlayerError::NotFound => no_match("Chronologie indisponible pour cette partie."),
            e => player_error(e, None),
        })
}

/// `GET /v1/early-deaths/{puuid}?matches=a,b`: the player's deaths before ten
/// minutes on those stored games (no Riot call: missing ones are queued).
async fn early_deaths(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<EarlyDeaths>, Response> {
    let ids: Vec<String> = q
        .get("matches")
        .map(|m| m.split(',').map(str::to_string).collect())
        .unwrap_or_default();
    if !valid_puuid(&puuid)
        || ids.is_empty()
        || ids.len() > ASKED_MAX
        || !ids.iter().all(|id| valid_match_id(id))
    {
        return Err(bad_request("Identifiant de partie invalide."));
    }
    let players = deps.players.clone();
    tokio::task::spawn_blocking(move || players.early_deaths(&puuid, &ids))
        .await
        .map_err(|e| ApiError::Task(e).into_response())?
        .map(Json)
        .map_err(|e| player_error(e, None))
}

/// Only the participants of a stored game are looked up.
async fn ranks(
    State(deps): State<AppDeps>,
    Path(match_id): Path<String>,
) -> Result<Json<MatchRanks>, Response> {
    if !valid_match_id(&match_id) {
        return Err(bad_request("Identifiant de partie invalide."));
    }
    let (repo, id) = (deps.repo.clone(), match_id.clone());
    let summary = tokio::task::spawn_blocking(move || repo.match_summary(&id))
        .await
        .map_err(|e| ApiError::Task(e).into_response())?
        .map_err(|e| ApiError::Db(e).into_response())?
        .ok_or_else(|| no_match("Partie inconnue."))?;
    let puuids = summary.participants.into_iter().map(|p| p.puuid).collect();
    Ok(Json(deps.live.ranks(&match_id, puuids).await))
}

/// Players one question may ask about (a game holds ten).
const MET_MAX: usize = 10;
/// Stored summaries looked at.
const MET_SCAN: usize = 5_000;

/// `GET /v1/met/{puuid}?with=a,b`: which of these players the stored games of
/// `puuid` already hold (no Riot call).
async fn met_players(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<MetPlayers>, Response> {
    let others: Vec<String> = q
        .get("with")
        .map(|w| w.split(',').map(str::to_string).collect())
        .unwrap_or_default();
    if !valid_puuid(&puuid)
        || others.is_empty()
        || others.len() > MET_MAX
        || !others.iter().all(|o| valid_puuid(o))
    {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let repo = deps.repo.clone();
    tokio::task::spawn_blocking(move || {
        let (games, truncated) = repo.summaries_of(&puuid, MET_SCAN)?;
        let others: Vec<&str> = others.iter().map(String::as_str).collect();
        Ok::<_, crate::db::DbError>(MetPlayers {
            players: met(&games, &puuid, &others),
            truncated,
        })
    })
    .await
    .map_err(|e| ApiError::Task(e).into_response())?
    .map(Json)
    .map_err(|e| ApiError::Db(e).into_response())
}

async fn lp(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<LpHistory>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let players = deps.players.clone();
    scan(&SCANS, SCAN_WAIT, move || players.lp(&puuid)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn long_readings_take_turns_and_a_wait_is_bounded() {
        static ONE: Semaphore = Semaphore::const_new(1);
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let first = tokio::spawn(scan(&ONE, Duration::from_secs(5), move || {
            let _ = wait.recv();
            Ok(1)
        }));
        while ONE.available_permits() > 0 {
            tokio::task::yield_now().await;
        }
        let refused = scan(&ONE, Duration::from_millis(20), || Ok(2)).await;
        assert_eq!(
            refused.err().map(|r| r.status()),
            Some(StatusCode::TOO_MANY_REQUESTS)
        );
        go.send(()).unwrap();
        assert_eq!(first.await.unwrap().map(|Json(n)| n).ok(), Some(1));
        let next = scan(&ONE, Duration::from_secs(5), || Ok(3)).await;
        assert_eq!(next.map(|Json(n)| n).ok(), Some(3));
    }
}
