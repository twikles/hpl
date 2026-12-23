//! `GET /v1/status`: the troubles of every region served, for key holders only.

use std::sync::Arc;

use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{Region, ServerAlert};
use serde::Serialize;

use super::{ApiError, AppDeps};
use crate::ops::{now_secs, RegionHealth};
use crate::riot::rate_limiter::RateLimiter;
use crate::time::rfc3339_from_millis;

struct Source {
    region: Region,
    health: Arc<RegionHealth>,
    limiter: Arc<RateLimiter>,
    collecting: bool,
}

#[derive(Clone)]
pub(super) struct Sources(Arc<Vec<Source>>);

impl Sources {
    pub(super) fn new(main: &AppDeps, korea: Option<&AppDeps>) -> Self {
        let source = |region, d: &AppDeps| Source {
            region,
            health: d.health.clone(),
            limiter: d.limiter.clone(),
            collecting: d.cfg.crawler_enabled,
        };
        let main_region = Region::parse(&main.cfg.platform).unwrap_or_default();
        let mut all = vec![source(main_region, main)];
        all.extend(korea.map(|k| source(Region::Kr, k)));
        Self(Arc::new(all))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    alerts: Vec<Alert>,
    regions: Vec<RegionStatus>,
}

#[derive(Serialize)]
struct Alert {
    kind: ServerAlert,
    region: Region,
    since: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RegionStatus {
    region: Region,
    collecting: bool,
    last_progress_at: Option<String>,
    last_backup_at: Option<String>,
    backup_error: Option<String>,
    disk_free_bytes: Option<u64>,
}

pub(super) fn routes() -> Router<AppDeps> {
    Router::new().route("/status", get(status))
}

async fn status(Extension(sources): Extension<Sources>) -> Result<Json<Status>, ApiError> {
    // Open access lets keyless callers in: not here.
    if crate::guest::current().is_some() {
        return Err(ApiError::Unauthorized);
    }
    let now = now_secs();
    let date = |secs: i64| rfc3339_from_millis(secs.saturating_mul(1000));
    let mut out = Status {
        alerts: Vec::new(),
        regions: Vec::new(),
    };
    for s in sources.0.iter() {
        let alerts = s
            .health
            .alerts(s.collecting, s.limiter.key_refused_since(), now);
        out.alerts
            .extend(alerts.into_iter().map(|(kind, since)| Alert {
                kind,
                region: s.region,
                since: since.map(date),
            }));
        let f = s.health.figures();
        out.regions.push(RegionStatus {
            region: s.region,
            collecting: s.collecting,
            last_progress_at: f.progressed_at.map(date),
            last_backup_at: f.last_backup_at.map(date),
            backup_error: f.backup_error.map(|(_, why)| why),
            disk_free_bytes: f.disk_free,
        });
    }
    Ok(Json(out))
}
