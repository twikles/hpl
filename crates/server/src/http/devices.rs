//! Approved devices (`DEVICE_GATE`): the check made on `/v1` requests,
//! `GET /v1/device` for the caller and the admin device's `/v1/devices`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Path, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use hpl_shared::{
    DeviceEntry, DeviceGate, DeviceList, DeviceState, DeviceStatus, DEVICE_HEADER,
    DEVICE_NAME_HEADER,
};
use sha2::{Digest, Sha256};

use super::{error_with_message, guard, ApiError, AppDeps};
use crate::db::{Device, Repo};
use crate::ops::now_secs;
use crate::time::rfc3339_from_millis;

/// Characters of the hash shown to people.
pub const CODE_LEN: usize = 12;
/// New devices an address may register per hour, and all of them per day.
const PER_SOURCE_PER_HOUR: u32 = 5;
const PER_DAY: u32 = 30;
const NAME_MAX: usize = 40;

/// Set on a request whose access key was accepted.
#[derive(Clone, Copy)]
pub(super) struct Keyed;

/// Shared by every region: the devices live in the main database.
pub(super) struct Devices {
    gate: DeviceGate,
    repo: Arc<Repo>,
    per_source: guard::Window,
    per_day: guard::Window,
    old_app_requests: AtomicU64,
}

/// What a request says of its device.
struct Caller {
    hash: String,
    name: String,
    source: String,
}

fn caller(headers: &HeaderMap) -> Option<Caller> {
    let secret = headers.get(DEVICE_HEADER)?.as_bytes();
    // Long enough not to be guessed.
    if !(32..=128).contains(&secret.len()) {
        return None;
    }
    let name = headers
        .get(DEVICE_NAME_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(|n| n.trim().chars().take(NAME_MAX).collect())
        .unwrap_or_default();
    Some(Caller {
        hash: Sha256::digest(secret)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
        name,
        source: guard::source(headers).unwrap_or_default(),
    })
}

fn code(hash: &str) -> String {
    hash.chars().take(CODE_LEN).collect()
}

fn entry(d: Device) -> DeviceEntry {
    let date = |secs: i64| rfc3339_from_millis(secs.saturating_mul(1000));
    DeviceEntry {
        code: code(&d.hash),
        name: d.name,
        status: d.status,
        admin: d.admin,
        created_at: date(d.created_at),
        last_seen_at: date(d.last_seen_at),
    }
}

impl Devices {
    pub(super) fn new(deps: &AppDeps) -> Arc<Self> {
        Arc::new(Self {
            gate: deps.cfg.device_gate,
            repo: deps.repo.clone(),
            per_source: guard::Window::over(PER_SOURCE_PER_HOUR, Duration::from_secs(3600)),
            per_day: guard::Window::over(PER_DAY, Duration::from_secs(24 * 3600)),
            old_app_requests: AtomicU64::new(0),
        })
    }

    /// The caller's device, registered if it is new and the gate is on
    /// (blocking).
    fn look(&self, c: &Caller) -> Result<Option<Device>, ApiError> {
        let now = now_secs();
        if let Some(known) = self.repo.device(&c.hash)? {
            self.repo.touch_device(&known, &c.name, now)?;
            return Ok(Some(known));
        }
        if self.gate == DeviceGate::Off {
            return Ok(None);
        }
        let at = Instant::now();
        // The source first: one over its share uses none of the total.
        if !(self.per_source.allow(&c.source, at) && self.per_day.allow("", at)) {
            return Ok(None);
        }
        let added = self.repo.add_device(&c.hash, &c.name, now)?;
        if let Some(d) = &added {
            tracing::info!(
                "nouvel appareil en attente : {} « {} »",
                code(&d.hash),
                d.name
            );
        }
        Ok(added)
    }

    async fn find(self: &Arc<Self>, c: Caller) -> Result<(String, Option<Device>), ApiError> {
        let devices = self.clone();
        tokio::task::spawn_blocking(move || {
            let found = devices.look(&c)?;
            Ok((c.hash, found))
        })
        .await?
    }

    async fn require_admin(self: &Arc<Self>, headers: &HeaderMap) -> Result<Device, Response> {
        let refused = || {
            error_with_message(
                StatusCode::FORBIDDEN,
                "not_admin",
                "Réservé à l'appareil administrateur.".to_string(),
            )
        };
        let c = caller(headers).ok_or_else(refused)?;
        let (_, found) = self.find(c).await.map_err(IntoResponse::into_response)?;
        found
            .filter(|d| d.admin && d.status == DeviceStatus::Approved)
            .ok_or_else(refused)
    }
}

fn refusal(code: &str, message: &str) -> Response {
    error_with_message(StatusCode::UNAUTHORIZED, code, message.to_string())
}

/// The check itself. A revoked device is refused even with a key; otherwise a
/// valid access key passes.
pub(super) async fn check(
    State(devices): State<Arc<Devices>>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    // These answer for themselves.
    if devices.gate == DeviceGate::Off || path == "/device" || path.starts_with("/devices") {
        return next.run(req).await;
    }
    let keyed = req.extensions().get::<Keyed>().is_some();
    let enforced = devices.gate == DeviceGate::Enforce;
    let Some(c) = caller(req.headers()) else {
        if keyed {
            return next.run(req).await;
        }
        devices.old_app_requests.fetch_add(1, Ordering::Relaxed);
        return if enforced {
            refusal(
                "device_required",
                "Ce serveur n'accepte que les appareils approuvés : mettez HPL à jour.",
            )
        } else {
            next.run(req).await
        };
    };
    let status = match devices.find(c).await {
        Ok((_, found)) => found.map(|d| d.status),
        // Observing blocks nothing, a failing database included.
        Err(e) if !enforced => {
            tracing::warn!("appareils : {e}");
            return next.run(req).await;
        }
        Err(e) => return e.into_response(),
    };
    match status {
        _ if !enforced => next.run(req).await,
        Some(DeviceStatus::Approved) => next.run(req).await,
        Some(DeviceStatus::Revoked) => refusal(
            "device_revoked",
            "L'accès de cet appareil a été retiré par l'administrateur.",
        ),
        _ if keyed => next.run(req).await,
        _ => refusal(
            "device_pending",
            "Cet appareil attend l'approbation de l'administrateur.",
        ),
    }
}

pub(super) fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/device", get(own))
        .route("/devices", get(list))
        .route("/devices/{code}/approve", post(approve))
        .route("/devices/{code}/revoke", post(revoke))
}

async fn own(
    Extension(devices): Extension<Arc<Devices>>,
    headers: HeaderMap,
) -> Result<Json<DeviceState>, Response> {
    let Some(c) = caller(&headers) else {
        return Err(ApiError::BadRequest.into_response());
    };
    let (hash, found) = devices.find(c).await.map_err(IntoResponse::into_response)?;
    Ok(Json(DeviceState {
        gate: devices.gate,
        status: found.as_ref().map(|d| d.status),
        code: code(&hash),
        admin: found.is_some_and(|d| d.admin && d.status == DeviceStatus::Approved),
    }))
}

async fn listed(devices: &Arc<Devices>) -> Result<Json<DeviceList>, Response> {
    let repo = devices.repo.clone();
    let all = tokio::task::spawn_blocking(move || repo.devices())
        .await
        .map_err(|e| ApiError::from(e).into_response())?
        .map_err(|e| ApiError::from(e).into_response())?;
    Ok(Json(DeviceList {
        gate: devices.gate,
        devices: all.into_iter().map(entry).collect(),
        old_app_requests: devices.old_app_requests.load(Ordering::Relaxed),
    }))
}

async fn list(
    Extension(devices): Extension<Arc<Devices>>,
    headers: HeaderMap,
) -> Result<Json<DeviceList>, Response> {
    devices.require_admin(&headers).await?;
    listed(&devices).await
}

async fn change(
    devices: Arc<Devices>,
    headers: HeaderMap,
    wanted: String,
    status: DeviceStatus,
) -> Result<Json<DeviceList>, Response> {
    let admin = devices.require_admin(&headers).await?;
    // Never an admin device from the app: no one locks themselves out.
    let repo = devices.repo.clone();
    let done = tokio::task::spawn_blocking(move || {
        let target_is_admin = repo
            .devices()?
            .iter()
            .any(|d| d.admin && d.hash.starts_with(&wanted));
        if status == DeviceStatus::Revoked && (target_is_admin || admin.hash.starts_with(&wanted)) {
            return Ok(None);
        }
        repo.set_device(&wanted, status, None)
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(|e| ApiError::from(e).into_response())?;
    match done {
        Some(d) => {
            tracing::info!("appareil {} : {:?}", code(&d.hash), d.status);
            listed(&devices).await
        }
        None => Err(ApiError::BadRequest.into_response()),
    }
}

async fn approve(
    Extension(devices): Extension<Arc<Devices>>,
    Path(wanted): Path<String>,
    headers: HeaderMap,
) -> Result<Json<DeviceList>, Response> {
    change(devices, headers, wanted, DeviceStatus::Approved).await
}

async fn revoke(
    Extension(devices): Extension<Arc<Devices>>,
    Path(wanted): Path<String>,
    headers: HeaderMap,
) -> Result<Json<DeviceList>, Response> {
    change(devices, headers, wanted, DeviceStatus::Revoked).await
}
