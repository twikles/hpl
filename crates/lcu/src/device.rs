//! This PC's identity towards hpl-server: a secret made once and kept in the
//! app's folder, sent with each request. Nothing to type.

use std::path::Path;
use std::sync::OnceLock;

use hpl_shared::{DEFAULT_SERVER_URL, DEVICE_HEADER, DEVICE_NAME_HEADER};
use reqwest::header::{HeaderMap, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::Url;
use sha2::{Digest, Sha256};

/// Not one of the stores that « Réinitialiser les données locales » erases:
/// a reset PC stays approved.
const FILE: &str = "device-id";
const NAME_MAX: usize = 40;

/// The secret of this PC and its name.
static IDENTITY: OnceLock<(String, String)> = OnceLock::new();

fn valid(secret: &str) -> bool {
    secret.len() == 64 && secret.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The secret kept in `dir`, made on the first call.
fn secret(dir: &Path) -> std::io::Result<String> {
    let path = dir.join(FILE);
    match std::fs::read_to_string(&path) {
        Ok(kept) if valid(kept.trim()) => return Ok(kept.trim().to_string()),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        // Unreadable for now: a new one would have to be approved again.
        Err(e) => return Err(e),
    }
    let new = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    std::fs::create_dir_all(dir)?;
    std::fs::write(&path, &new)?;
    Ok(new)
}

fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// What `url`'s server knows this PC by: each server gets its own secret, so
/// that none can present itself elsewhere as this PC. The public server keeps
/// the first one, under which devices were approved.
fn secret_for(secret: &str, url: &Url) -> String {
    let public = Url::parse(DEFAULT_SERVER_URL).is_ok_and(|p| p.origin() == url.origin());
    if public {
        return secret.to_string();
    }
    let port = url.port().map_or(String::new(), |p| format!(":{p}"));
    let host = Sha256::digest(format!("{}{port}", url.host_str().unwrap_or_default()));
    hex(Sha256::new()
        .chain_update(secret)
        .chain_update(host)
        .finalize())
}

/// Redirects followed by the server clients: within the same server, or to its
/// own HTTPS address. Elsewhere, the key and the secret would leave with it.
pub(crate) fn redirects() -> Policy {
    Policy::custom(|attempt| {
        let to = attempt.url();
        let stays = attempt.previous().last().is_some_and(|from| {
            let upgrade = from.scheme() == "http" && to.scheme() == "https";
            from.origin() == to.origin()
                || (upgrade
                    && from.host_str() == to.host_str()
                    && (from.port(), to.port()) == (None, None))
        });
        if stays && attempt.previous().len() <= 3 {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

fn headers_for(secret: &str, name: &str) -> HeaderMap {
    let mut map = HeaderMap::new();
    if let Ok(mut v) = HeaderValue::from_str(secret) {
        v.set_sensitive(true);
        map.insert(DEVICE_HEADER, v);
    }
    let name: String = name
        .chars()
        .filter(|c| c.is_ascii_graphic() || *c == ' ')
        .take(NAME_MAX)
        .collect();
    if let Ok(v) = HeaderValue::from_str(&name) {
        map.insert(DEVICE_NAME_HEADER, v);
    }
    map
}

/// Called once at startup, before the server clients are built.
pub fn init(dir: &Path) {
    let name = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_default();
    match secret(dir) {
        Ok(s) => {
            let _ = IDENTITY.set((s, name));
        }
        Err(e) => tracing::warn!("identifiant d'appareil indisponible : {e}"),
    }
}

/// What the server clients add to a request for `url` (nothing before [`init`]).
pub(crate) fn headers(url: &Url) -> HeaderMap {
    IDENTITY
        .get()
        .map_or_else(HeaderMap::new, |(secret, name)| {
            headers_for(&secret_for(secret, url), name)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_secret_is_made_once_and_survives() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("app");
        let first = secret(&dir).unwrap();
        assert!(valid(&first));
        assert_eq!(secret(&dir).unwrap(), first);
        std::fs::write(dir.join(FILE), "abîmé").unwrap();
        let next = secret(&dir).unwrap();
        assert!(valid(&next) && next != first);
    }

    #[test]
    fn each_server_knows_this_pc_by_its_own_secret() {
        let mine = "a".repeat(64);
        let of = |url: &str| secret_for(&mine, &Url::parse(url).unwrap());
        // Already approved there: unchanged.
        assert_eq!(of(&format!("{DEFAULT_SERVER_URL}/v1/home")), mine);
        let nas = of("http://nas:8787/v1/home");
        assert!(valid(&nas) && nas != mine);
        assert_eq!(of("http://nas:8787/v1/device"), nas);
        assert_ne!(of("http://nas:8788/"), nas);
        // Behind its own HTTPS or not, one server.
        assert_eq!(of("http://hpl.example/"), of("https://hpl.example/"));
        assert_ne!(of("https://hpl.tailba84cd.ts.net.example/"), mine);
        assert_ne!(of("https://hpl.tailba84cd.ts.net:8443/"), mine);
    }

    #[test]
    fn the_name_is_sent_as_plain_short_text() {
        let map = headers_for(&"a".repeat(64), &format!("PC\n é {}", "x".repeat(60)));
        let name = map[DEVICE_NAME_HEADER].to_str().unwrap();
        assert_eq!(name.len(), NAME_MAX);
        assert!(name.starts_with("PC  x"), "{name}");
        assert!(map[DEVICE_HEADER].is_sensitive());
    }
}
