//! This PC's identity towards hpl-server: a secret made once and kept in the
//! app's folder, sent with each request. Nothing to type.

use std::path::Path;
use std::sync::OnceLock;

use hpl_shared::{DEVICE_HEADER, DEVICE_NAME_HEADER};
use reqwest::header::{HeaderMap, HeaderValue};

/// Not one of the stores that « Réinitialiser les données locales » erases:
/// a reset PC stays approved.
const FILE: &str = "device-id";
const NAME_MAX: usize = 40;

static HEADERS: OnceLock<HeaderMap> = OnceLock::new();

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
            let _ = HEADERS.set(headers_for(&s, &name));
        }
        Err(e) => tracing::warn!("identifiant d'appareil indisponible : {e}"),
    }
}

/// What the server clients add to their requests (nothing before [`init`]).
pub(crate) fn headers() -> HeaderMap {
    HEADERS.get().cloned().unwrap_or_default()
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
    fn the_name_is_sent_as_plain_short_text() {
        let map = headers_for(&"a".repeat(64), &format!("PC\n é {}", "x".repeat(60)));
        let name = map[DEVICE_NAME_HEADER].to_str().unwrap();
        assert_eq!(name.len(), NAME_MAX);
        assert!(name.starts_with("PC  x"), "{name}");
        assert!(map[DEVICE_HEADER].is_sensitive());
    }
}
