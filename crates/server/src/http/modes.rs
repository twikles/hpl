//! `GET /v1/modes/{aram|flex}/…`: what the crawler collected for these queues.
//! A queue without data answers empty, never with solo figures.

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{GameMode, ModeChampion, ModeChampionStats, ModeChoice, ModeTierList, Role};

use super::{ApiError, AppDeps};
use crate::db::{ModeChoiceRow, Repo};

/// Choices under this many games are left out.
const MIN_CHOICE_GAMES: u32 = 30;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/modes/{mode}/tierlist", get(tierlist))
        .route("/modes/{mode}/champion/{id}", get(champion))
}

/// The queue and, in Flex only, the role asked for.
fn filters(mode: &str, q: &HashMap<String, String>) -> Result<(GameMode, Option<Role>), ApiError> {
    let mode = GameMode::parse(mode).ok_or(ApiError::BadRequest)?;
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| ApiError::BadRequest)?,
        ),
    };
    Ok((mode, role.filter(|_| mode == GameMode::Flex)))
}

/// Runs `read` off the async workers, on the current patch (the newest stored
/// one when Data Dragon does not answer).
async fn on_patch<T: Send + 'static>(
    deps: &AppDeps,
    read: impl FnOnce(&Repo, String) -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let repo = deps.repo.clone();
    tokio::task::spawn_blocking(move || {
        let patch = match current {
            Some(p) => p,
            None => repo.patches()?.into_iter().next().unwrap_or_default(),
        };
        read(&repo, patch)
    })
    .await?
}

fn share(games: u64, matches: u64) -> f64 {
    games as f64 / matches.max(1) as f64
}

async fn tierlist(
    State(deps): State<AppDeps>,
    Path(mode): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ModeTierList>, ApiError> {
    let (mode, role) = filters(&mode, &q)?;
    let min_games = deps.cfg.min_games;
    let list = on_patch(&deps, move |repo, patch| {
        let (matches, since_ms) = repo.mode_totals(mode, &patch)?;
        let champions = repo
            .mode_picks(mode, &patch, role, None)?
            .into_iter()
            .filter(|c| c.games >= u64::from(min_games))
            .map(|c| ModeChampion {
                champion_id: c.champion_id,
                games: c.games,
                wins: c.wins,
                presence: share(c.games, matches),
                pentas: c.pentas,
            })
            .collect();
        Ok(ModeTierList {
            mode,
            patch,
            role,
            matches,
            since_ms,
            min_games,
            champions,
        })
    })
    .await?;
    Ok(Json(list))
}

fn of_kind(rows: &[ModeChoiceRow], kind: &str) -> Vec<ModeChoice> {
    rows.iter()
        .filter(|c| c.kind == kind)
        .map(|c| ModeChoice {
            ids: c.ids.clone(),
            games: c.games,
            wins: c.wins,
        })
        .collect()
}

async fn champion(
    State(deps): State<AppDeps>,
    Path((mode, id)): Path<(String, String)>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ModeChampionStats>, ApiError> {
    let (mode, role) = filters(&mode, &q)?;
    let champion_id = id
        .parse::<u32>()
        .ok()
        .filter(|&v| v != 0)
        .ok_or(ApiError::BadRequest)?;
    let min_games = deps.cfg.min_games;
    let stats = on_patch(&deps, move |repo, patch| {
        let (matches, since_ms) = repo.mode_totals(mode, &patch)?;
        let pick = repo
            .mode_picks(mode, &patch, role, Some(champion_id))?
            .first()
            .copied()
            .unwrap_or_default();
        let choices = repo.mode_choices(mode, &patch, role, champion_id, MIN_CHOICE_GAMES)?;
        Ok(ModeChampionStats {
            mode,
            patch,
            champion_id,
            role,
            matches,
            since_ms,
            games: pick.games,
            wins: pick.wins,
            presence: share(pick.games, matches),
            pentas: pick.pentas,
            low_data: pick.games < u64::from(min_games),
            min_games,
            min_choice_games: MIN_CHOICE_GAMES,
            final_items: of_kind(&choices, "item"),
            keystones: of_kind(&choices, "keystone"),
            spells: of_kind(&choices, "spells"),
        })
    })
    .await?;
    Ok(Json(stats))
}
