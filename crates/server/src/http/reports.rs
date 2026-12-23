//! `POST /v1/reports`: a problem report of an app, kept in a file for the
//! administrator. Nothing serves them back.

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Extension, Json, Router};
use hpl_shared::{head, scrub, tail, Report, REPORT_DESCRIPTION_MAX, REPORT_LOGS_MAX};

use super::{bad_request, error_with_message, open, ApiError, AppDeps};
use crate::reports::{ReportError, ReportStore};

/// Body of one report, at most (the app sends far less).
const MAX_BODY: usize = 64 * 1024;
const MAX_VERSION: usize = 32;

pub fn routes() -> Router<AppDeps> {
    Router::new().route(
        "/reports",
        post(receive).layer(DefaultBodyLimit::max(MAX_BODY)),
    )
}

/// Filtered again (an app's own filter is not to be relied on), then bounded.
fn filtered(sent: &Report, known: &[String]) -> Report {
    Report {
        kind: sent.kind,
        version: sent
            .version
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || ".-+".contains(*c))
            .take(MAX_VERSION)
            .collect(),
        description: head(&scrub(&sent.description, known), REPORT_DESCRIPTION_MAX).to_string(),
        logs: tail(&scrub(&sent.logs, known), REPORT_LOGS_MAX).to_string(),
    }
}

async fn receive(
    State(deps): State<AppDeps>,
    Extension(store): Extension<Arc<ReportStore>>,
    Json(sent): Json<Report>,
) -> Result<Response, ApiError> {
    let mut known = deps.cfg.access_keys.clone();
    known.push(deps.cfg.riot_api_key.clone());
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    // Off the async threads: filtering a full body takes a while, then the disk.
    let saved = tokio::task::spawn_blocking(move || {
        let report = filtered(&sent, &known);
        let empty = report.description.trim().is_empty() && report.logs.trim().is_empty();
        (!empty).then(|| store.save(&report, now_ms))
    })
    .await?;
    let Some(saved) = saved else {
        return Ok(bad_request("Signalement vide."));
    };
    Ok(match saved {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(ReportError::TooMany) => open::too_many(),
        Err(e) => {
            tracing::warn!("signalement non gardé : {e}");
            error_with_message(
                StatusCode::SERVICE_UNAVAILABLE,
                "reports_unavailable",
                "Ce serveur ne garde pas les signalements.".to_string(),
            )
        }
    })
}
