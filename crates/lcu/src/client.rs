//! HTTPS client for the League Client API.

use crate::credentials::LcuCredentials;
use reqwest::Method;
use serde::de::DeserializeOwned;
use serde_json::Value;

#[derive(thiserror::Error, Debug)]
pub enum LcuError {
    #[error("lcu http {0}")]
    Http(u16),
    #[error(transparent)]
    Net(#[from] reqwest::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

#[derive(Clone)]
pub struct LcuClient {
    http: reqwest::Client,
    base: String,
    creds: LcuCredentials,
}

impl LcuClient {
    /// The client always talks to 127.0.0.1, whose certificate is self-signed
    /// by Riot, so certificate validation is disabled.
    pub fn new(creds: &LcuCredentials) -> Self {
        // Building with static options cannot fail in practice; fall back to a
        // default client rather than panicking.
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .no_proxy()
            .build()
            .unwrap_or_default();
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
