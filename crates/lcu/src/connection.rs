//! Connection manager: discovers the League client, holds the WAMP WebSocket
//! and reconnects by itself after a client restart.

use crate::client::{LcuClient, LcuError};
use crate::credentials::LcuCredentials;
use crate::gameflow;
use base64::Engine;
use futures_util::{future::BoxFuture, SinkExt, StreamExt};
use hpl_shared::GameflowPhase;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, http::HeaderValue, Message};
use tokio_tungstenite::Connector;
use tokio_util::sync::CancellationToken;

const SESSION_PATH: &str = "/lol-champ-select/v1/session";
const SUBSCRIBE_TOPIC: &str = "OnJsonApiEvent_lol-champ-select_v1_session";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// A WebSocket that closes sooner than this after opening counts as flapping.
const STABLE_AFTER: Duration = Duration::from_secs(5);
/// Upper bound of the reconnection delay while the client flaps.
const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// Reconnection delay: `base` normally, doubling (capped at `MAX_BACKOFF`)
/// for each consecutive WebSocket that dropped shortly after opening.
struct Backoff {
    base: Duration,
    max: Duration,
    streak: u32,
}

impl Backoff {
    fn new(base: Duration, max: Duration) -> Self {
        Self {
            base,
            max: max.max(base),
            streak: 0,
        }
    }

    fn reset(&mut self) {
        self.streak = 0;
    }

    /// Records how a connection attempt ended and returns the delay to wait.
    /// `lived`: how long the WebSocket stayed open (`None`: never opened).
    fn next_delay(&mut self, lived: Option<Duration>) -> Duration {
        match lived {
            Some(l) if l < STABLE_AFTER => self.streak = self.streak.saturating_add(1),
            _ => self.streak = 0,
        }
        let shift = self.streak.saturating_sub(1).min(16);
        self.base
            .checked_mul(1u32 << shift)
            .map_or(self.max, |d| d.min(self.max))
    }
}

#[derive(Debug, Clone)]
pub enum LcuEvent {
    /// The WebSocket is up and subscribed.
    Connected(LcuClient),
    /// The WebSocket closed or failed; polling resumes.
    Disconnected,
    /// Current champ-select session (`None`: no session / deleted).
    Session(Option<Value>),
    /// Client gameflow phase changed (also emitted once after connecting).
    /// `queue_id` comes from `/lol-gameflow/v1/session`, `None` when unknown.
    Gameflow {
        phase: GameflowPhase,
        queue_id: Option<u32>,
    },
}

pub type Discover = Arc<dyn Fn() -> BoxFuture<'static, Option<LcuCredentials>> + Send + Sync>;

/// Why a connection attempt ended.
enum Exit {
    /// Cancelled or receiver dropped: stop the task.
    Stop,
    /// Connection lost (or never established): go back to polling. Carries
    /// when the WebSocket opened. `Lost(None)` (connect or subscribe failed,
    /// so no usable connection) resets the backoff streak to 0: the client is
    /// presumably gone, not flapping.
    Lost(Option<tokio::time::Instant>),
}

/// Runs one connection attempt with the given credentials.
type Runner = Arc<
    dyn Fn(LcuCredentials, mpsc::Sender<LcuEvent>, CancellationToken) -> BoxFuture<'static, Exit>
        + Send
        + Sync,
>;

/// Spawns the connection task. It polls `discover` every `poll` until the
/// client is found, then keeps a subscribed WebSocket open, emitting
/// [`LcuEvent`]s. It exits on cancellation or when the receiver is dropped.
/// While backing off after a flapping connection it keeps polling `discover`
/// every `poll` and reconnects at once if the credentials change.
pub fn spawn_connection(
    discover: Discover,
    poll: Duration,
    cancel: CancellationToken,
) -> mpsc::Receiver<LcuEvent> {
    let runner: Runner = Arc::new(|creds, tx, cancel| {
        Box::pin(async move { run_connection(&creds, &tx, &cancel).await })
    });
    spawn_loop(discover, poll, cancel, runner)
}

fn spawn_loop(
    discover: Discover,
    poll: Duration,
    cancel: CancellationToken,
    runner: Runner,
) -> mpsc::Receiver<LcuEvent> {
    let (tx, rx) = mpsc::channel(32);
    tokio::spawn(async move {
        let mut backoff = Backoff::new(poll, MAX_BACKOFF);
        let mut last: Option<LcuCredentials> = None;
        let mut pending: Option<LcuCredentials> = None;
        loop {
            let creds = match pending.take() {
                Some(c) => Some(c),
                None => tokio::select! {
                    _ = cancel.cancelled() => return,
                    _ = tx.closed() => return,
                    c = discover() => c,
                },
            };
            let lived = match creds {
                Some(creds) => {
                    last = Some(creds.clone());
                    match runner(creds, tx.clone(), cancel.clone()).await {
                        Exit::Stop => return,
                        Exit::Lost(opened) => opened.map(|o| o.elapsed()),
                    }
                }
                None => None,
            };
            let delay = backoff.next_delay(lived);
            let deadline = tokio::time::Instant::now() + delay;
            loop {
                let step =
                    poll.min(deadline.saturating_duration_since(tokio::time::Instant::now()));
                tokio::select! {
                    _ = cancel.cancelled() => return,
                    _ = tx.closed() => return,
                    _ = tokio::time::sleep(step) => {}
                }
                if tokio::time::Instant::now() >= deadline {
                    break;
                }
                // Mid-backoff: a relaunched client has new credentials.
                let c = tokio::select! {
                    _ = cancel.cancelled() => return,
                    _ = tx.closed() => return,
                    c = discover() => c,
                };
                if c.is_some() && c != last {
                    backoff.reset();
                    pending = c;
                    break;
                }
            }
        }
    });
    rx
}

/// Sends an event, giving up on cancellation or when the receiver is gone.
/// Returns `false` if the task must stop.
async fn emit(tx: &mpsc::Sender<LcuEvent>, cancel: &CancellationToken, ev: LcuEvent) -> bool {
    tokio::select! {
        _ = cancel.cancelled() => false,
        r = tx.send(ev) => r.is_ok(),
    }
}

async fn run_connection(
    creds: &LcuCredentials,
    tx: &mpsc::Sender<LcuEvent>,
    cancel: &CancellationToken,
) -> Exit {
    let connect = tokio::time::timeout(CONNECT_TIMEOUT, connect_ws(creds));
    let mut ws = tokio::select! {
        _ = cancel.cancelled() => return Exit::Stop,
        r = connect => match r {
            Ok(Ok(ws)) => ws,
            Ok(Err(e)) => {
                tracing::debug!("lcu websocket connect failed: {e}");
                return Exit::Lost(None);
            }
            Err(_) => {
                tracing::debug!("lcu websocket connect timed out");
                return Exit::Lost(None);
            }
        },
    };

    for topic in [SUBSCRIBE_TOPIC, gameflow::PHASE_TOPIC] {
        let subscribe = json!([5, topic]).to_string();
        if let Err(e) = ws.send(Message::Text(subscribe.into())).await {
            tracing::debug!("lcu websocket subscribe failed: {e}");
            return Exit::Lost(None);
        }
    }
    let opened = tokio::time::Instant::now();

    // Inherent race: an event pushed between the subscribe frame and the
    // initial GET may be seen both ways (GET result, then the pushed event);
    // consumers treat Session as idempotent state, so this is harmless.
    let client = LcuClient::new(creds);
    if !emit(tx, cancel, LcuEvent::Connected(client.clone())).await {
        return Exit::Stop;
    }

    // From here on a Disconnected must follow any exit other than Stop.
    let initial = tokio::select! {
        _ = cancel.cancelled() => return Exit::Stop,
        r = client.get::<Value>(SESSION_PATH) => r,
    };
    let initial = match initial {
        Ok(v) => Some(v),
        Err(LcuError::Http(404)) => None,
        Err(e) => {
            tracing::warn!("initial champ select session fetch failed: {e}");
            None
        }
    };
    if !emit(tx, cancel, LcuEvent::Session(initial)).await {
        return Exit::Stop;
    }

    let phase = tokio::select! {
        _ = cancel.cancelled() => return Exit::Stop,
        r = client.get::<Value>(gameflow::PHASE_PATH) => r,
    };
    match phase.ok().as_ref().and_then(gameflow::parse_phase) {
        Some(phase) => {
            let queue_id = tokio::select! {
                _ = cancel.cancelled() => return Exit::Stop,
                q = queue_id_for(&client, &phase) => q,
            };
            if !emit(tx, cancel, LcuEvent::Gameflow { phase, queue_id }).await {
                return Exit::Stop;
            }
        }
        None => tracing::debug!("initial gameflow phase unavailable"),
    }

    loop {
        let msg = tokio::select! {
            _ = cancel.cancelled() => return Exit::Stop,
            _ = tx.closed() => return Exit::Stop,
            m = ws.next() => m,
        };
        match msg {
            Some(Ok(Message::Text(t))) => {
                let ev = match parse_event(t.as_str()) {
                    Some(Frame::Session(session)) => Some(LcuEvent::Session(session)),
                    Some(Frame::Phase(phase)) => {
                        let queue_id = tokio::select! {
                            _ = cancel.cancelled() => return Exit::Stop,
                            q = queue_id_for(&client, &phase) => q,
                        };
                        Some(LcuEvent::Gameflow { phase, queue_id })
                    }
                    None => None,
                };
                if let Some(ev) = ev {
                    if !emit(tx, cancel, ev).await {
                        return Exit::Stop;
                    }
                }
            }
            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
            Some(Ok(_)) => {}
        }
    }
    if emit(tx, cancel, LcuEvent::Disconnected).await {
        Exit::Lost(Some(opened))
    } else {
        Exit::Stop
    }
}

/// A WAMP event we act on.
#[derive(Debug, PartialEq)]
enum Frame {
    /// Champ-select session (`None`: deleted).
    Session(Option<Value>),
    /// New gameflow phase.
    Phase(GameflowPhase),
}

/// Queue of the game for `phase`: none while idle, otherwise read from the
/// gameflow session (best effort, a failure just leaves it unknown).
async fn queue_id_for(client: &LcuClient, phase: &GameflowPhase) -> Option<u32> {
    if *phase == GameflowPhase::Idle {
        return None;
    }
    match client.get::<Value>(gameflow::SESSION_PATH).await {
        Ok(s) => gameflow::queue_id_of(&s),
        Err(e) => {
            tracing::debug!("gameflow session fetch failed: {e}");
            None
        }
    }
}

/// Parses a WAMP `[8, topic, {data, eventType, uri}]` frame, routed by the
/// payload `uri` (falling back to the topic). `None`: not an event we care about.
fn parse_event(text: &str) -> Option<Frame> {
    let frame: Value = serde_json::from_str(text).ok()?;
    let arr = frame.as_array()?;
    if arr.first()?.as_u64()? != 8 {
        return None;
    }
    let payload = arr.get(2)?;
    let event_type = payload.get("eventType")?.as_str()?;
    let uri = payload.get("uri").and_then(Value::as_str);
    let topic = arr.get(1).and_then(Value::as_str);
    let is_phase = uri == Some(gameflow::PHASE_PATH)
        || (uri.is_none() && topic == Some(gameflow::PHASE_TOPIC));
    let data = payload.get("data").filter(|d| !d.is_null());
    if is_phase {
        return match event_type {
            "Create" | "Update" => gameflow::parse_phase(data?).map(Frame::Phase),
            "Delete" => Some(Frame::Phase(GameflowPhase::Idle)),
            _ => None,
        };
    }
    if uri.is_some_and(|u| u != SESSION_PATH) {
        return None;
    }
    match event_type {
        "Create" | "Update" => Some(Frame::Session(data.cloned())),
        "Delete" => Some(Frame::Session(None)),
        _ => None,
    }
}

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Why the WebSocket could not be opened. Messages never contain the
/// password (header values are not echoed).
#[derive(thiserror::Error, Debug)]
enum WsConnectError {
    #[error("websocket: {0}")]
    WebSocket(#[from] tokio_tungstenite::tungstenite::Error),
    #[error("invalid authorization header")]
    Header(#[from] tokio_tungstenite::tungstenite::http::header::InvalidHeaderValue),
    #[error("tls: {0}")]
    Tls(#[from] rustls::Error),
}

async fn connect_ws(creds: &LcuCredentials) -> Result<Ws, WsConnectError> {
    crate::tls::ensure_crypto_provider();
    let mut req = format!("wss://127.0.0.1:{}/", creds.port).into_client_request()?;
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", creds.password));
    req.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&format!("Basic {auth}"))?,
    );
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptAnyCert))
        .with_no_client_auth();
    let (ws, _) = tokio_tungstenite::connect_async_tls_with_config(
        req,
        None,
        false,
        Some(Connector::Rustls(Arc::new(config))),
    )
    .await?;
    Ok(ws)
}

/// Accepts any server certificate. This is acceptable ONLY because the host is
/// hard-coded to 127.0.0.1 and the League client uses a self-signed certificate.
#[derive(Debug)]
struct AcceptAnyCert;

impl ServerCertVerifier for AcceptAnyCert {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: fn(u64) -> Duration = Duration::from_secs;

    #[test]
    fn backoff_grows_on_flapping_and_caps() {
        let mut b = Backoff::new(S(3), S(30));
        let short = Some(Duration::from_millis(200));
        let got: Vec<_> = (0..7).map(|_| b.next_delay(short)).collect();
        assert_eq!(got, [S(3), S(6), S(12), S(24), S(30), S(30), S(30)]);
    }

    #[test]
    fn backoff_resets_after_a_stable_connection_or_failed_connect() {
        let mut b = Backoff::new(S(3), S(30));
        for _ in 0..4 {
            b.next_delay(Some(S(1)));
        }
        assert_eq!(b.next_delay(Some(STABLE_AFTER)), S(3));
        b.next_delay(Some(S(1)));
        assert_eq!(b.next_delay(Some(S(1))), S(6));
        assert_eq!(b.next_delay(None), S(3));
    }

    #[test]
    fn backoff_never_below_base_nor_overflowing() {
        let mut b = Backoff::new(S(60), S(30));
        for _ in 0..100 {
            assert_eq!(b.next_delay(Some(S(1))), S(60));
        }
    }

    type Calls = Arc<std::sync::Mutex<Vec<(Duration, LcuCredentials)>>>;

    fn creds(port: u16) -> LcuCredentials {
        LcuCredentials {
            port,
            password: "p".into(),
        }
    }

    /// Fake connection: records (time since start, creds), stays "open" for
    /// the next scripted lifetime (default 0), then reports Lost.
    fn fake_runner(start: tokio::time::Instant, calls: Calls, lives: Vec<Duration>) -> Runner {
        let lives = Arc::new(std::sync::Mutex::new(lives.into_iter()));
        Arc::new(move |c, _tx, _cancel| {
            let calls = calls.clone();
            let lives = lives.clone();
            Box::pin(async move {
                calls.lock().unwrap().push((start.elapsed(), c));
                let opened = tokio::time::Instant::now();
                let live = lives.lock().unwrap().next().unwrap_or_default();
                tokio::time::sleep(live).await;
                Exit::Lost(Some(opened))
            })
        })
    }

    fn secs(calls: &Calls) -> Vec<u64> {
        calls
            .lock()
            .unwrap()
            .iter()
            .map(|(t, _)| t.as_secs())
            .collect()
    }

    #[tokio::test(start_paused = true)]
    async fn loop_backs_off_on_flapping_and_resets_after_a_stable_connection() {
        let start = tokio::time::Instant::now();
        let calls = Calls::default();
        let discover: Discover = Arc::new(|| Box::pin(async { Some(creds(1)) }));
        let runner = fake_runner(start, calls.clone(), vec![S(0), S(0), S(0), S(6)]);
        let cancel = CancellationToken::new();
        let _rx = spawn_loop(discover, S(3), cancel.clone(), runner);
        tokio::time::sleep(S(200)).await;
        cancel.cancel();
        // 3, 6, 12 backoff; the 4th lives 6 s (>= 5 s): back to 3 s; then it
        // flaps again: 3, 6, 12, 24, 30, 30.
        assert_eq!(secs(&calls)[..6], [0, 3, 9, 21, 30, 33]);
        assert_eq!(secs(&calls)[6..9], [39, 51, 75]);
    }

    #[tokio::test(start_paused = true)]
    async fn loop_leaves_backoff_when_credentials_change() {
        let start = tokio::time::Instant::now();
        let calls = Calls::default();
        let slot = Arc::new(std::sync::Mutex::new(creds(1)));
        let discover: Discover = {
            let slot = slot.clone();
            Arc::new(move || {
                let c = slot.lock().unwrap().clone();
                Box::pin(async move { Some(c) })
            })
        };
        let runner = fake_runner(start, calls.clone(), vec![]);
        let cancel = CancellationToken::new();
        let _rx = spawn_loop(discover, S(3), cancel.clone(), runner);
        tokio::time::sleep(S(5)).await;
        *slot.lock().unwrap() = creds(2);
        tokio::time::sleep(S(3)).await; // t = 8: the 6 s backoff (3..9) was cut at 6
        cancel.cancel();
        let got = calls.lock().unwrap().clone();
        assert_eq!(secs(&calls), [0, 3, 6]);
        assert_eq!(got[2].1, creds(2));
    }

    #[tokio::test(start_paused = true)]
    async fn loop_stops_on_cancel_during_backoff() {
        let start = tokio::time::Instant::now();
        let calls = Calls::default();
        let discover: Discover = Arc::new(|| Box::pin(async { Some(creds(1)) }));
        let runner = fake_runner(start, calls.clone(), vec![]);
        let cancel = CancellationToken::new();
        let mut rx = spawn_loop(discover, S(3), cancel.clone(), runner);
        tokio::time::sleep(S(4)).await;
        cancel.cancel();
        assert!(rx.recv().await.is_none());
    }

    #[test]
    fn parses_event_types() {
        let f = |t: &str| {
            parse_event(&format!(
                r#"[8,"OnJsonApiEvent",{{"data":{{"a":1}},"eventType":"{t}","uri":"/lol-champ-select/v1/session"}}]"#
            ))
        };
        assert_eq!(f("Create"), Some(Frame::Session(Some(json!({"a":1})))));
        assert_eq!(f("Update"), Some(Frame::Session(Some(json!({"a":1})))));
        assert_eq!(f("Delete"), Some(Frame::Session(None)));
        assert_eq!(f("Other"), None);
        assert_eq!(
            parse_event(r#"[8,"t",{"eventType":"Update","uri":"/lol-champ-select/v1/session"}]"#),
            Some(Frame::Session(None))
        );
        assert_eq!(parse_event("[5,\"x\"]"), None);
        assert_eq!(parse_event("garbage"), None);
    }

    #[test]
    fn routes_gameflow_phase_events_and_ignores_other_uris() {
        let phase = |t: &str, data: &str| {
            parse_event(&format!(
                r#"[8,"OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",{{"data":{data},"eventType":"{t}","uri":"/lol-gameflow/v1/gameflow-phase"}}]"#
            ))
        };
        assert_eq!(
            phase("Update", "\"ReadyCheck\""),
            Some(Frame::Phase(GameflowPhase::ReadyCheck))
        );
        assert_eq!(
            phase("Update", "\"Weird\""),
            Some(Frame::Phase(GameflowPhase::Other("Weird".into())))
        );
        assert_eq!(
            phase("Delete", "null"),
            Some(Frame::Phase(GameflowPhase::Idle))
        );
        assert_eq!(phase("Update", "null"), None);
        assert_eq!(phase("Update", "42"), None);
        // A phase event must never be mistaken for a champ-select session.
        assert_ne!(
            phase("Update", "\"ChampSelect\""),
            Some(Frame::Session(Some(json!("ChampSelect"))))
        );
        assert_eq!(
            parse_event(r#"[8,"x",{"data":{},"eventType":"Update","uri":"/lol-other/v1/x"}]"#),
            None
        );
    }
}
