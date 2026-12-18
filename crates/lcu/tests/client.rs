mod support;

use futures_util::{SinkExt, StreamExt};
use hpl_lcu::{LcuClient, LcuCredentials, LcuError};
use reqwest::Method;
use serde_json::{json, Value};
use std::sync::Arc;
use support::fake_lcu::{FakeLcu, WS_TOPIC};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

#[tokio::test]
async fn get_current_summoner_ok() {
    let fake = FakeLcu::start().await;
    let client = LcuClient::new(&fake.creds);
    let v: Value = client
        .get("/lol-summoner/v1/current-summoner")
        .await
        .unwrap();
    assert_eq!(v["summonerId"], 4242);
    assert_eq!(client.credentials(), &fake.creds);
    let id = hpl_lcu::fetch_current_riot_id(&client).await.unwrap();
    assert_eq!(
        (id.game_name.as_str(), id.tag_line.as_str()),
        ("Fake", "EUW")
    );
    fake.stop().await;
}

#[tokio::test]
async fn wrong_password_is_401() {
    let fake = FakeLcu::start().await;
    let bad = LcuCredentials {
        port: fake.creds.port,
        password: "nope".into(),
    };
    let err = LcuClient::new(&bad)
        .get::<Value>("/lol-summoner/v1/current-summoner")
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Http(401)), "{err:?}");
    fake.stop().await;
}

#[tokio::test]
async fn session_404_and_no_content_is_none() {
    let fake = FakeLcu::start().await;
    let client = LcuClient::new(&fake.creds);
    let err = client
        .get::<Value>("/lol-champ-select/v1/session")
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Http(404)), "{err:?}");
    let r = client
        .send(
            Method::PATCH,
            "/lol-champ-select/v1/session/my-selection",
            Some(&json!({"spell1Id": 4})),
        )
        .await
        .unwrap();
    assert!(r.is_none());
    assert_eq!(
        fake.state.lock().unwrap().my_selection,
        Some(json!({"spell1Id": 4}))
    );
    fake.stop().await;
}

#[tokio::test]
async fn pages_post_respects_capacity_and_failure_flag() {
    let fake = FakeLcu::start().await;
    let client = LcuClient::new(&fake.creds);
    for _ in 0..2 {
        let r = client
            .send(
                Method::POST,
                "/lol-perks/v1/pages",
                Some(&json!({"name": "HPL · x"})),
            )
            .await
            .unwrap();
        assert!(r.is_some());
    }
    let err = client
        .send(
            Method::POST,
            "/lol-perks/v1/pages",
            Some(&json!({"name": "y"})),
        )
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Http(400)));
    fake.state.lock().unwrap().fail_post_pages = true;
    fake.state.lock().unwrap().pages.clear();
    let err = client
        .send(
            Method::POST,
            "/lol-perks/v1/pages",
            Some(&json!({"name": "y"})),
        )
        .await
        .unwrap_err();
    assert!(matches!(err, LcuError::Http(500)));
    fake.stop().await;
}

#[derive(Debug)]
struct NoVerify;
impl rustls::client::danger::ServerCertVerifier for NoVerify {
    fn verify_server_cert(
        &self,
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &[rustls::pki_types::CertificateDer<'_>],
        _: &rustls::pki_types::ServerName<'_>,
        _: &[u8],
        _: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

async fn ws_connect(
    creds: &LcuCredentials,
    password: &str,
) -> Result<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    tokio_tungstenite::tungstenite::Error,
> {
    use base64::Engine;
    let mut req = format!("wss://127.0.0.1:{}/", creds.port)
        .into_client_request()
        .unwrap();
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{password}"));
    req.headers_mut()
        .insert("Authorization", format!("Basic {auth}").parse().unwrap());
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(NoVerify))
        .with_no_client_auth();
    let (ws, _) = tokio_tungstenite::connect_async_tls_with_config(
        req,
        None,
        false,
        Some(tokio_tungstenite::Connector::Rustls(Arc::new(cfg))),
    )
    .await?;
    Ok(ws)
}

#[tokio::test]
async fn websocket_requires_auth_and_delivers_pushed_events() {
    let fake = FakeLcu::start().await;
    assert!(ws_connect(&fake.creds, "wrong").await.is_err());

    let mut ws = ws_connect(&fake.creds, &fake.creds.password).await.unwrap();
    ws.send(Message::text(json!([5, WS_TOPIC]).to_string()))
        .await
        .unwrap();
    // Let the server register the subscription before pushing.
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    fake.push("/lol-champ-select/v1/session", "Update", json!({"x": 1}));
    let msg = tokio::time::timeout(std::time::Duration::from_secs(5), ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let v: Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
    assert_eq!(v[0], 8);
    assert_eq!(v[1], WS_TOPIC);
    assert_eq!(v[2]["uri"], "/lol-champ-select/v1/session");
    assert_eq!(v[2]["eventType"], "Update");
    assert_eq!(v[2]["data"], json!({"x": 1}));
    fake.stop().await;
}

#[tokio::test]
async fn hung_server_times_out_instead_of_hanging() {
    // Accepts TCP connections and never answers.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((sock, _)) = listener.accept().await {
            held.push(sock);
        }
    });
    let creds = LcuCredentials {
        port,
        password: "x".into(),
    };
    let client = LcuClient::with_timeouts(
        &creds,
        std::time::Duration::from_millis(300),
        std::time::Duration::from_millis(300),
    );
    let started = std::time::Instant::now();
    let err = client.get::<Value>("/anything").await.unwrap_err();
    assert!(matches!(err, LcuError::Net(_)), "{err:?}");
    assert!(started.elapsed() < std::time::Duration::from_secs(3));
}
