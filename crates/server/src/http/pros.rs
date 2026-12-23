//! `GET /v1/pros` and `GET /v1/pros/builds/{champion}?role=&from=&limit=`:
//! stored games only (no Riot call here), both regions at once. `region` picks
//! the server stack as everywhere else; `from` filters the games.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Path, Query};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{ProBuilds, ProList, Region, Role};

use super::{ApiError, AppDeps};
use crate::db::{DbError, Repo};
use crate::pros::{builds, list, Roster};

const LIMIT_DEFAULT: usize = 30;
const LIMIT_MAX: usize = 100;

/// The accounts listed and the database of each served region.
#[derive(Clone)]
pub(super) struct Pros {
    roster: Arc<Roster>,
    sources: Vec<(Region, Arc<Repo>)>,
}

impl Pros {
    pub(super) fn new(main: &AppDeps, korea: Option<&AppDeps>) -> Self {
        let main_region = Region::parse(&main.cfg.platform).unwrap_or_default();
        let mut sources = vec![(main_region, main.repo.clone())];
        sources.extend(korea.map(|k| (Region::Kr, k.repo.clone())));
        Pros {
            roster: Arc::new(Roster::embedded(main.cfg.pro_candidates)),
            sources,
        }
    }

    /// Runs `read` over the wanted databases, off the async workers.
    async fn read<T: Send + 'static>(
        &self,
        from: Option<Region>,
        read: impl FnOnce(&[(Region, &Repo)], &Roster) -> Result<T, DbError> + Send + 'static,
    ) -> Result<T, Response> {
        let pros = self.clone();
        tokio::task::spawn_blocking(move || {
            let sources: Vec<(Region, &Repo)> = pros
                .sources
                .iter()
                .filter(|(region, _)| from.is_none_or(|f| f == *region))
                .map(|(region, repo)| (*region, repo.as_ref()))
                .collect();
            read(&sources, &pros.roster)
        })
        .await
        .map_err(|e| ApiError::from(e).into_response())?
        .map_err(|e| ApiError::from(e).into_response())
    }
}

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/pros", get(players))
        .route("/pros/builds/{champion_id}", get(champion_builds))
}

async fn players(Extension(pros): Extension<Pros>) -> Result<Json<ProList>, Response> {
    pros.read(None, list).await.map(Json)
}

async fn champion_builds(
    Extension(pros): Extension<Pros>,
    Path(champion_id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ProBuilds>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let champion_id: u32 = champion_id
        .parse()
        .ok()
        .filter(|id| *id > 0)
        .ok_or_else(bad)?;
    let set = |name: &str| q.get(name).filter(|v| !v.is_empty());
    let role = set("role")
        .map(|r| {
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone())).map_err(|_| bad())
        })
        .transpose()?;
    let from = set("from")
        .map(|f| Region::parse(f).ok_or_else(bad))
        .transpose()?;
    let limit = match set("limit") {
        None => LIMIT_DEFAULT,
        Some(l) => l
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=LIMIT_MAX).contains(n))
            .ok_or_else(bad)?,
    };
    pros.read(from, move |sources, roster| {
        Ok(ProBuilds {
            champion_id,
            games: builds(sources, roster, champion_id, role, limit)?,
            source: roster.source.clone(),
        })
    })
    .await
    .map(Json)
}
