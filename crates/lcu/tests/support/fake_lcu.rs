//! In-process fake League Client: HTTPS + WSS on one TLS port, Basic auth on both.
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Request, State,
    },
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, patch},
    Json, Router,
};
use axum_server::{tls_rustls::RustlsConfig, Handle};
use base64::Engine;
use hpl_lcu::LcuCredentials;
use serde_json::{json, Value};
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    net::{SocketAddr, TcpListener},
    sync::{Arc, Mutex},
};
use tokio::sync::broadcast;

pub const WS_TOPIC: &str = "OnJsonApiEvent";

#[derive(Default)]
pub struct FakeState {
    pub pages: Vec<Value>,
    pub owned_page_count: u32,
    pub summoner_id: u64,
    pub item_sets: Value,
    pub session: Option<Value>,
    pub my_selection: Option<Value>,
    /// Body of `GET /lol-gameflow/v1/gameflow-phase`; `None` serves "None".
    pub gameflow_phase: Option<String>,
    /// Body of `GET /lol-gameflow/v1/session`; `None` answers 404.
    pub gameflow_session: Option<Value>,
    pub fail_post_pages: bool,
    /// Test knob: `PUT /lol-perks/v1/pages/{id}` answers 500.
    pub fail_put_pages: bool,
    /// Test knob: `DELETE /lol-perks/v1/pages/{id}` answers 500 (page kept).
    pub fail_delete_pages: bool,
    /// Ids passed to `DELETE /lol-perks/v1/pages/{id}`, in order.
    pub deleted_page_ids: Vec<u64>,
    /// Bodies received by `PUT /lol-perks/v1/pages/{id}`, in order.
    pub put_page_bodies: Vec<Value>,
    /// Test knob: `GET /lol-perks/v1/pages` keeps listing deleted pages, like
    /// the client right after a delete.
    pub lagging_delete: bool,
    /// Test knob: the champ-select selection PATCH answers 500.
    pub fail_patch_selection: bool,
    pub ghost_pages: Vec<Value>,
    /// Ids received by `PUT /lol-perks/v1/currentpage`, in order.
    pub current_page_puts: Vec<u64>,
    /// `canAddCustomPage` of the inventory; `None` leaves the field out.
    pub can_add_custom_page: Option<bool>,
    /// Test knob: serve an inventory without `ownedPageCount`.
    pub omit_owned_page_count: bool,
    /// Body of `GET /lol-ranked/v1/current-ranked-stats`; `None` answers 404.
    pub ranked_stats: Option<Value>,
    /// Bodies of the collection endpoints; `None` answers 404.
    pub champions: Option<Value>,
    pub skins: Option<Value>,
    pub skin_data: Option<Value>,
    pub skin_lines: Option<Value>,
    pub shop: Option<Value>,
    /// `GET /lol-champion-mastery/v1/local-player/champion-mastery` (404 without).
    pub mastery: Option<Value>,
    pub wards: Option<Value>,
    next_page_id: u64,
}

impl FakeState {
    pub fn clone_pages(&self) -> Vec<Value> {
        self.pages.clone()
    }
}

pub struct FakeLcu {
    pub creds: LcuCredentials,
    pub state: Arc<Mutex<FakeState>>,
    events: broadcast::Sender<Value>,
    handle: Handle<SocketAddr>,
}

#[derive(Clone)]
struct Shared {
    state: Arc<Mutex<FakeState>>,
    events: broadcast::Sender<Value>,
    expected_auth: String,
}

fn random_password() -> String {
    let mut out = String::new();
    for _ in 0..2 {
        out.push_str(&format!(
            "{:016x}",
            RandomState::new().build_hasher().finish()
        ));
    }
    out
}

impl FakeLcu {
    pub async fn start() -> FakeLcu {
        // rustls 0.23 needs a process-level provider (axum-server and reqwest pull different ones).
        hpl_lcu::ensure_crypto_provider();

        let cert = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()])
            .expect("self-signed cert");
        let tls = RustlsConfig::from_pem(
            cert.cert.pem().into_bytes(),
            cert.signing_key.serialize_pem().into_bytes(),
        )
        .await
        .expect("tls config");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let password = random_password();
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{password}"));

        let state = Arc::new(Mutex::new(FakeState {
            owned_page_count: 2,
            summoner_id: 4242,
            item_sets: json!({"accountId": 4242, "itemSets": [], "timestamp": 0}),
            ..Default::default()
        }));
        let (events, _) = broadcast::channel(64);
        let shared = Shared {
            state: state.clone(),
            events: events.clone(),
            expected_auth: format!("Basic {auth}"),
        };

        let app = Router::new()
            .route("/", get(ws_upgrade))
            .route("/lol-perks/v1/pages", get(get_pages).post(post_page))
            .route(
                "/lol-perks/v1/pages/{id}",
                axum::routing::delete(delete_page).put(put_page),
            )
            .route(
                "/lol-perks/v1/currentpage",
                axum::routing::put(put_current_page),
            )
            .route("/lol-perks/v1/inventory", get(inventory))
            .route("/lol-summoner/v1/current-summoner", get(current_summoner))
            .route("/lol-ranked/v1/current-ranked-stats", get(ranked_stats))
            .route(
                "/lol-champions/v1/inventories/{id}/champions-minimal",
                get(champions_minimal),
            )
            .route(
                "/lol-champions/v1/inventories/{id}/skins-minimal",
                get(skins_minimal),
            )
            .route("/lol-game-data/assets/v1/skins.json", get(skin_data))
            .route("/lol-game-data/assets/v1/skinlines.json", get(skin_lines))
            .route("/lol-catalog/v1/items/CHAMPION_SKIN", get(shop))
            .route(
                "/lol-champion-mastery/v1/local-player/champion-mastery",
                get(mastery),
            )
            .route(
                "/lol-collections/v1/inventories/{id}/ward-skins",
                get(ward_skins),
            )
            .route("/lol-game-data/assets/wards/{file}", get(ward_image))
            .route(
                "/lol-item-sets/v1/item-sets/{id}/sets",
                get(get_item_sets).put(put_item_sets),
            )
            .route("/lol-champ-select/v1/session", get(get_session))
            .route("/lol-gameflow/v1/gameflow-phase", get(get_gameflow_phase))
            .route("/lol-gameflow/v1/session", get(get_gameflow_session))
            .route(
                "/lol-champ-select/v1/session/my-selection",
                patch(patch_selection),
            )
            .layer(middleware::from_fn_with_state(shared.clone(), require_auth))
            .with_state(shared);

        let handle = Handle::new();
        let server = axum_server::from_tcp_rustls(listener, tls)
            .unwrap()
            .handle(handle.clone())
            .serve(app.into_make_service_with_connect_info::<SocketAddr>());
        tokio::spawn(async move {
            let _ = server.await;
        });

        FakeLcu {
            creds: LcuCredentials { port, password },
            state,
            events,
            handle,
        }
    }

    /// Pushes a WAMP event to every subscribed websocket client.
    pub fn push(&self, uri: &str, event_type: &str, data: Value) {
        let _ = self.events.send(json!([
            8,
            format!("{WS_TOPIC}{}", uri.replace('/', "_")),
            {"data": data, "eventType": event_type, "uri": uri}
        ]));
    }

    pub async fn stop(self) {
        self.handle.shutdown();
        // Give the listener a moment to release the port.
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

async fn require_auth(State(s): State<Shared>, req: Request, next: Next) -> Response {
    let ok = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == s.expected_auth);
    if ok {
        next.run(req).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

async fn ws_upgrade(State(s): State<Shared>, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(move |socket| ws_session(socket, s.events.subscribe()))
}

async fn ws_session(mut socket: WebSocket, mut rx: broadcast::Receiver<Value>) {
    let mut topics: Vec<String> = Vec::new();
    loop {
        tokio::select! {
            msg = socket.recv() => match msg {
                Some(Ok(Message::Text(t))) => {
                    if let Ok(Value::Array(a)) = serde_json::from_str::<Value>(t.as_str()) {
                        if a.first().and_then(Value::as_u64) == Some(5) {
                            if let Some(topic) = a.get(1).and_then(Value::as_str) {
                                topics.push(topic.to_string());
                            }
                        }
                    }
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
            ev = rx.recv() => match ev {
                Ok(v) => {
                    let topic = v.get(1).and_then(Value::as_str).unwrap_or_default();
                    // Like the real LCU: topic-specific subscribers get the
                    // specific topic; generic "OnJsonApiEvent" subscribers get
                    // every event under the generic topic.
                    let out = if topics.iter().any(|t| t == topic) {
                        Some(v.clone())
                    } else if topics.iter().any(|t| t == WS_TOPIC) {
                        let mut g = v.clone();
                        g[1] = json!(WS_TOPIC);
                        Some(g)
                    } else {
                        None
                    };
                    if let Some(out) = out {
                        if socket.send(Message::Text(out.to_string().into())).await.is_err() {
                            break;
                        }
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(_) => break,
            },
        }
    }
}

fn lock(s: &Shared) -> std::sync::MutexGuard<'_, FakeState> {
    s.state.lock().unwrap_or_else(|e| e.into_inner())
}

async fn get_pages(State(s): State<Shared>) -> Json<Value> {
    let st = lock(&s);
    Json(Value::Array(
        st.pages.iter().chain(&st.ghost_pages).cloned().collect(),
    ))
}

async fn put_current_page(State(s): State<Shared>, Json(id): Json<u64>) -> StatusCode {
    let mut st = lock(&s);
    st.current_page_puts.push(id);
    for p in &mut st.pages {
        let is_it = p.get("id").and_then(Value::as_u64) == Some(id);
        if let Some(obj) = p.as_object_mut() {
            obj.insert("current".into(), json!(is_it));
        }
    }
    StatusCode::CREATED
}

async fn post_page(State(s): State<Shared>, Json(mut body): Json<Value>) -> Response {
    let mut st = lock(&s);
    if st.fail_post_pages {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let taken = st.pages.iter().filter(|p| p["isTemporary"] != true).count();
    if taken as u32 >= st.owned_page_count {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"message": "Max pages reached"})),
        )
            .into_response();
    }
    st.next_page_id += 1;
    let id = st.next_page_id;
    if let Some(obj) = body.as_object_mut() {
        obj.insert("id".into(), json!(id));
        obj.entry("isEditable").or_insert(json!(true));
        obj.entry("isActive").or_insert(json!(false));
        obj.entry("isDeletable").or_insert(json!(true));
        obj.entry("isValid").or_insert(json!(true));
    }
    st.pages.push(body.clone());
    Json(body).into_response()
}

/// Like the LCU: overwrites the page's fields in place, keeping its id.
async fn put_page(
    State(s): State<Shared>,
    Path(id): Path<u64>,
    Json(body): Json<Value>,
) -> StatusCode {
    let mut st = lock(&s);
    if st.fail_put_pages {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    st.put_page_bodies.push(body.clone());
    let Some(page) = st
        .pages
        .iter_mut()
        .find(|p| p.get("id").and_then(Value::as_u64) == Some(id))
    else {
        return StatusCode::NOT_FOUND;
    };
    if let (Some(dst), Some(src)) = (page.as_object_mut(), body.as_object()) {
        for (k, v) in src {
            if k != "id" {
                dst.insert(k.clone(), v.clone());
            }
        }
    }
    StatusCode::CREATED
}

async fn delete_page(State(s): State<Shared>, Path(id): Path<u64>) -> StatusCode {
    let mut st = lock(&s);
    st.deleted_page_ids.push(id);
    if st.fail_delete_pages {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    let before = st.pages.len();
    if st.lagging_delete {
        let gone = st
            .pages
            .iter()
            .find(|p| p.get("id").and_then(Value::as_u64) == Some(id))
            .cloned();
        st.ghost_pages.extend(gone);
    }
    st.pages
        .retain(|p| p.get("id").and_then(Value::as_u64) != Some(id));
    if st.pages.len() == before {
        StatusCode::NOT_FOUND
    } else {
        StatusCode::NO_CONTENT
    }
}

async fn inventory(State(s): State<Shared>) -> Json<Value> {
    let st = lock(&s);
    if st.omit_owned_page_count {
        return Json(json!({}));
    }
    let mut inv = json!({"ownedPageCount": st.owned_page_count});
    if let Some(can) = st.can_add_custom_page {
        inv["canAddCustomPage"] = json!(can);
    }
    Json(inv)
}

async fn ranked_stats(State(s): State<Shared>) -> Response {
    match lock(&s).ranked_stats.clone() {
        Some(v) => Json(v).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn current_summoner(State(s): State<Shared>) -> Json<Value> {
    let id = lock(&s).summoner_id;
    Json(
        json!({"summonerId": id, "puuid": format!("puuid-{id}"), "displayName": "Fake", "gameName": "Fake", "tagLine": "EUW"}),
    )
}

fn body_or_404(body: Option<Value>) -> Response {
    match body {
        Some(v) => Json(v).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn champions_minimal(State(s): State<Shared>, Path(id): Path<u64>) -> Response {
    let st = lock(&s);
    body_or_404(st.champions.clone().filter(|_| id == st.summoner_id))
}

async fn skins_minimal(State(s): State<Shared>, Path(id): Path<u64>) -> Response {
    let st = lock(&s);
    body_or_404(st.skins.clone().filter(|_| id == st.summoner_id))
}

async fn ward_skins(State(s): State<Shared>, Path(id): Path<u64>) -> Response {
    let st = lock(&s);
    body_or_404(st.wards.clone().filter(|_| id == st.summoner_id))
}

/// `ok.png` is a PNG, `page.png` is not an image, anything else is missing.
async fn ward_image(Path(file): Path<String>) -> Response {
    match file.as_str() {
        "ok.png" => b"\x89PNG\r\n\x1a\nx".to_vec().into_response(),
        "page.png" => "<html></html>".into_response(),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn skin_lines(State(s): State<Shared>) -> Response {
    body_or_404(lock(&s).skin_lines.clone())
}

async fn mastery(State(s): State<Shared>) -> Response {
    body_or_404(lock(&s).mastery.clone())
}

async fn shop(State(s): State<Shared>) -> Response {
    body_or_404(lock(&s).shop.clone())
}

async fn skin_data(State(s): State<Shared>) -> Response {
    body_or_404(lock(&s).skin_data.clone())
}

async fn get_item_sets(State(s): State<Shared>, Path(_id): Path<u64>) -> Json<Value> {
    Json(lock(&s).item_sets.clone())
}

async fn put_item_sets(
    State(s): State<Shared>,
    Path(_id): Path<u64>,
    Json(body): Json<Value>,
) -> StatusCode {
    lock(&s).item_sets = body;
    StatusCode::NO_CONTENT
}

async fn get_session(State(s): State<Shared>) -> Response {
    match lock(&s).session.clone() {
        Some(v) => Json(v).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn patch_selection(State(s): State<Shared>, Json(body): Json<Value>) -> StatusCode {
    if lock(&s).fail_patch_selection {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    lock(&s).my_selection = Some(body);
    StatusCode::NO_CONTENT
}

async fn get_gameflow_phase(State(s): State<Shared>) -> Json<Value> {
    let phase = lock(&s)
        .gameflow_phase
        .clone()
        .unwrap_or_else(|| "None".to_string());
    Json(json!(phase))
}

async fn get_gameflow_session(State(s): State<Shared>) -> Response {
    match lock(&s).gameflow_session.clone() {
        Some(v) => Json(v).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
