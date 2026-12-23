//! `?region=euw|kr` on every `/v1` route (absent = EUW): Korea has its own
//! database, limiter and services, reached by the same handlers.

use std::collections::HashMap;

use axum::extract::{Query, Request, State};
use axum::http::{Extensions, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use axum::Router;
use hpl_shared::{Region, REGION_HEADER};
use tower::ServiceExt;

use super::{bad_request, error_with_message};

pub(super) async fn switch(
    State(korea): State<Option<Router>>,
    req: Request,
    next: Next,
) -> Response {
    let asked = Query::<HashMap<String, String>>::try_from_uri(req.uri())
        .ok()
        .and_then(|Query(mut q)| q.remove("region"))
        .filter(|r| !r.is_empty());
    let region = match asked.as_deref().map(Region::parse) {
        None => Region::Euw,
        Some(Some(region)) => region,
        Some(None) => return bad_request("Région inconnue : euw ou kr."),
    };
    if region == Region::Euw {
        return next.run(req).await;
    }
    let Some(korea) = korea else {
        return error_with_message(
            StatusCode::SERVICE_UNAVAILABLE,
            "region_unavailable",
            "La Corée n'est pas servie par ce serveur.".to_string(),
        );
    };
    let (mut parts, body) = req.into_parts();
    // The path parameters matched for this router must not add to the other's.
    parts.extensions = Extensions::new();
    let mut res = match korea.oneshot(Request::from_parts(parts, body)).await {
        Ok(res) => res,
        Err(never) => match never {},
    };
    res.headers_mut()
        .insert(REGION_HEADER, HeaderValue::from_static("kr"));
    res
}
