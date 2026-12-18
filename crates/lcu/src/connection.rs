//! Connection manager: discovers the League client, holds the WAMP WebSocket
//! and reconnects by itself after a client restart.

use crate::client::{LcuClient, LcuError};
use crate::credentials::LcuCredentials;
use base64::Engine;
use futures_util::{future::BoxFuture, SinkExt, StreamExt};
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

#[derive(Debug, Clone)]
pub enum LcuEvent {
    /// The WebSocket is up and subscribed.
    Connected(LcuClient),
    /// The WebSocket closed or failed; polling resumes.
    Disconnected,
    /// Current champ-select session (`None`: no session / deleted).
    Session(Option<Value>),
}

pub type Discover = Arc<dyn Fn() -> BoxFuture<'static, Option<LcuCredentials>> + Send + Sync>;

/// Why a connection attempt ended.
enum Exit {
    /// Cancelled or receiver dropped: stop the task.
    Stop,
    /// Connection lost (or never established): go back to polling.
    Lost,
}

/// Spawns the connection task. It polls `discover` every `poll` until the
/// client is found, then keeps a subscribed WebSocket open, emitting
/// [`LcuEvent`]s. It exits on cancellation or when the receiver is dropped.
pub fn spawn_connection(
    discover: Discover,
    poll: Duration,
    cancel: CancellationToken,
) -> mpsc::Receiver<LcuEvent> {
    let (tx, rx) = mpsc::channel(32);
    tokio::spawn(async move {
        loop {
            let creds = tokio::select! {
                _ = cancel.cancelled() => return,
                _ = tx.closed() => return,
                c = discover() => c,
            };
            if let Some(creds) = creds {
                if let Exit::Stop = run_connection(&creds, &tx, &cancel).await {
                    return;
                }
            }
            tokio::select! {
                _ = cancel.cancelled() => return,
                _ = tx.closed() => return,
                _ = tokio::time::sleep(poll) => {}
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
                return Exit::Lost;
            }
            Err(_) => {
                tracing::debug!("lcu websocket connect timed out");
                return Exit::Lost;
            }
        },
    };

    let subscribe = json!([5, SUBSCRIBE_TOPIC]).to_string();
    if let Err(e) = ws.send(Message::Text(subscribe.into())).await {
        tracing::debug!("lcu websocket subscribe failed: {e}");
        return Exit::Lost;
    }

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

    loop {
        let msg = tokio::select! {
            _ = cancel.cancelled() => return Exit::Stop,
            _ = tx.closed() => return Exit::Stop,
            m = ws.next() => m,
        };
        match msg {
            Some(Ok(Message::Text(t))) => {
                if let Some(session) = parse_event(t.as_str()) {
                    if !emit(tx, cancel, LcuEvent::Session(session)).await {
                        return Exit::Stop;
                    }
                }
            }
            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
            Some(Ok(_)) => {}
        }
    }
    if emit(tx, cancel, LcuEvent::Disconnected).await {
        Exit::Lost
    } else {
        Exit::Stop
    }
}

/// Parses a WAMP `[8, topic, {data, eventType}]` frame. Outer `None`: not an
/// event we care about; inner `None`: the session was deleted.
fn parse_event(text: &str) -> Option<Option<Value>> {
    let frame: Value = serde_json::from_str(text).ok()?;
    let arr = frame.as_array()?;
    if arr.first()?.as_u64()? != 8 {
        return None;
    }
    let payload = arr.get(2)?;
    match payload.get("eventType")?.as_str()? {
        "Create" | "Update" => Some(payload.get("data").filter(|d| !d.is_null()).cloned()),
        "Delete" => Some(None),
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

    #[test]
    fn parses_event_types() {
        let f = |t: &str| {
            parse_event(&format!(
                r#"[8,"OnJsonApiEvent",{{"data":{{"a":1}},"eventType":"{t}","uri":"/x"}}]"#
            ))
        };
        assert_eq!(f("Create"), Some(Some(json!({"a":1}))));
        assert_eq!(f("Update"), Some(Some(json!({"a":1}))));
        assert_eq!(f("Delete"), Some(None));
        assert_eq!(f("Other"), None);
        assert_eq!(
            parse_event(r#"[8,"t",{"eventType":"Update","uri":"/x"}]"#),
            Some(None)
        );
        assert_eq!(parse_event("[5,\"x\"]"), None);
        assert_eq!(parse_event("garbage"), None);
    }
}
