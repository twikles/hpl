//! HTTPS client for the League Client API.

use crate::credentials::LcuCredentials;
use reqwest::Method;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(thiserror::Error, Debug)]
pub enum LcuError {
    #[error("lcu http {0}")]
    Http(u16),
    #[error(transparent)]
    Net(#[from] reqwest::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    /// A precondition of an import failed (nothing was sent that could harm user data).
    #[error("import: {0}")]
    Import(String),
}

#[derive(Clone)]
pub struct LcuClient {
    http: reqwest::Client,
    base: String,
    creds: LcuCredentials,
}

impl std::fmt::Debug for LcuClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print the password.
        f.debug_struct("LcuClient")
            .field("port", &self.creds.port)
            .finish()
    }
}

impl LcuClient {
    /// The client always talks to 127.0.0.1, whose certificate is self-signed
    /// by Riot, so certificate validation is disabled.
    pub fn new(creds: &LcuCredentials) -> Self {
        Self::with_timeouts(creds, REQUEST_TIMEOUT, CONNECT_TIMEOUT)
    }

    #[doc(hidden)]
    pub fn with_timeouts(
        creds: &LcuCredentials,
        timeout: Duration,
        connect_timeout: Duration,
    ) -> Self {
        crate::tls::ensure_crypto_provider();
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .no_proxy()
            // Local: nothing to gain from compression.
            .no_gzip()
            .no_brotli()
            .timeout(timeout)
            .connect_timeout(connect_timeout)
            .build()
            .unwrap_or_else(|e| {
                // Building with static options should not fail. If it does, fall
                // back to a default client, which has NO timeouts and does not
                // accept the client's self-signed certificate (requests will fail).
                tracing::error!("failed to build LCU http client: {e}");
                reqwest::Client::default()
            });
        Self {
            http,
            base: format!("https://127.0.0.1:{}", creds.port),
            creds: creds.clone(),
        }
    }

    pub fn credentials(&self) -> &LcuCredentials {
        &self.creds
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, LcuError> {
        let value = self
            .send(Method::GET, path, None)
            .await?
            .unwrap_or(Value::Null);
        Ok(serde_json::from_value(value)?)
    }

    /// Raw body of a `GET`, for the client's game pictures.
    pub(crate) async fn get_bytes(&self, path: &str) -> Result<Vec<u8>, LcuError> {
        let resp = self
            .http
            .get(format!("{}{}", self.base, path))
            .basic_auth("riot", Some(&self.creds.password))
            .send()
            .await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(LcuError::Http(status.as_u16()));
        }
        Ok(resp.bytes().await?.to_vec())
    }

    /// Sends a request; 204 or an empty body yields `None`.
    pub async fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Option<Value>, LcuError> {
        let mut req = self
            .http
            .request(method, format!("{}{}", self.base, path))
            .basic_auth("riot", Some(&self.creds.password));
        if let Some(body) = body {
            req = req.json(body);
        }
        let resp = req.send().await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(LcuError::Http(status.as_u16()));
        }
        let bytes = resp.bytes().await?;
        if status == reqwest::StatusCode::NO_CONTENT || bytes.iter().all(u8::is_ascii_whitespace) {
            return Ok(None);
        }
        Ok(Some(serde_json::from_slice(&bytes)?))
    }
}
