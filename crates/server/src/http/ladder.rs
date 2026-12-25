//! `GET /v1/leaderboard?queue=solo|flex&role=&region=&pro=&limit=&offset=`: reads the
//! ladder cache kept by the background task (no Riot call here). The podium
//! (places 1 to 3) is always returned; `offset` and `limit` page the places
//! from the 4th on, so `offset=0` starts at place 4.

use std::collections::HashMap;
use std::time::Duration;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{ChampionPlayers, LadderQueue, LadderResponse, Region, Role};

use super::{ApiError, AppDeps};
use crate::ladder::{build_response, LIMIT_DEFAULT, LIMIT_MAX, OFFSET_MAX};
use crate::otp::{parse_limit, players};
use crate::tierlist::TtlCache;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/leaderboard", get(leaderboard))
        .route("/otps", get(otps))
        .layer(Extension(Otps::default()))
        .layer(Extension(Ladders::with_ttl_and_cap(
            LADDER_TTL,
            LADDERS_KEPT,
        )))
}

type Otps = TtlCache<ChampionPlayers>;

/// Building a ladder reads every ranked player: once per answer and minute. A
/// minute at most before an erased player leaves it.
type Ladders = TtlCache<LadderResponse>;
const LADDER_TTL: Duration = Duration::from_secs(60);
/// An answer weighs about 100 kB.
const LADDERS_KEPT: usize = 64;

/// `GET /v1/otps?limit=`: apex players mostly on one champion, by official
/// rank (stored games only, no Riot call).
async fn otps(
    State(deps): State<AppDeps>,
    Extension(cache): Extension<Otps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionPlayers>, Response> {
    let limit = parse_limit(q.get("limit").map(String::as_str))
        .ok_or_else(|| ApiError::BadRequest.into_response())?;
    let repo = deps.repo.clone();
    let out = cache
        .get_or_compute(limit.to_string(), move || {
            Ok::<_, ApiError>(Some(players(&repo, None, limit)?))
        })
        .await
        .map_err(IntoResponse::into_response)?
        .ok_or_else(|| ApiError::Unavailable.into_response())?;
    Ok(Json((*out).clone()))
}

async fn leaderboard(
    State(deps): State<AppDeps>,
    Extension(cache): Extension<Ladders>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<LadderResponse>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let queue = match q.get("queue") {
        None => LadderQueue::Solo,
        Some(s) => LadderQueue::parse(s).ok_or_else(bad)?,
    };
    // `region` already chose these dependencies (see `region.rs`): it only
    // has to name the platform they crawl.
    let region = deps.cfg.platform.clone();
    if q.get("region").is_some_and(|r| {
        !r.eq_ignore_ascii_case(&region) && Region::parse(r) != Region::parse(&region)
    }) {
        return Err(bad());
    }
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| bad())?,
        ),
    };
    let limit = match q.get("limit") {
        None => LIMIT_DEFAULT,
        Some(l) => l
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=LIMIT_MAX).contains(n))
            .ok_or_else(bad)?,
    };
    let offset = match q.get("offset") {
        None => 0,
        Some(o) => o
            .parse::<usize>()
            .ok()
            .filter(|n| *n <= OFFSET_MAX)
            .ok_or_else(bad)?,
    };
    let pro = match q.get("pro").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(bad()),
    };
    let repo = deps.repo.clone();
    let key = format!("{queue:?}|{role:?}|{pro}|{limit}|{offset}");
    let out = cache
        .get_or_compute(key, move || {
            build_response(&repo, queue, &region, role, pro, limit, offset)
                .map(Some)
                .map_err(ApiError::from)
        })
        .await
        .map_err(IntoResponse::into_response)?
        .ok_or_else(|| ApiError::Unavailable.into_response())?;
    Ok(Json((*out).clone()))
}
