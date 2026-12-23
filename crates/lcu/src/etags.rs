//! Réponses du serveur HPL portant un `ETag`, gardées en mémoire : la demande
//! suivante dit ce qu'elle a déjà (`If-None-Match`) et un `304` la sert sans la
//! retélécharger. Rien n'est écrit sur disque et la clé d'accès n'y entre pas.

use hpl_shared::ProfileErrorKind;
use serde::de::DeserializeOwned;
use std::sync::Mutex;

pub(crate) fn etag_of(resp: &reqwest::Response) -> Option<String> {
    let tag = resp.headers().get(reqwest::header::ETAG)?;
    tag.to_str().ok().map(str::to_string)
}

pub(crate) fn decode<T: DeserializeOwned>(body: &[u8]) -> Result<T, ProfileErrorKind> {
    serde_json::from_slice(body).map_err(|e| {
        tracing::warn!("server body could not be read: {e}");
        ProfileErrorKind::Server
    })
}

const MAX_ENTRIES: usize = 64;
const MAX_BODY: usize = 512 * 1024;
const MAX_TOTAL: usize = 8 * 1024 * 1024;

#[derive(Clone)]
pub(crate) struct Kept {
    pub tag: String,
    pub body: Vec<u8>,
}

/// Du plus anciennement rangé au plus récent, par adresse complète (serveur,
/// route et filtres).
#[derive(Default)]
pub(crate) struct Etags(Mutex<Vec<(String, Kept)>>);

impl Etags {
    pub fn get(&self, url: &str) -> Option<Kept> {
        let list = self.0.lock().unwrap_or_else(|e| e.into_inner());
        list.iter()
            .find(|(u, _)| u == url)
            .map(|(_, kept)| kept.clone())
    }

    /// Remplace ce qui était gardé pour `url` ; sans `ETag` (ou corps trop
    /// gros), plus rien n'est gardé.
    pub fn put(&self, url: &str, tag: Option<String>, body: &[u8]) {
        let mut list = self.0.lock().unwrap_or_else(|e| e.into_inner());
        list.retain(|(u, _)| u != url);
        let Some(tag) = tag.filter(|_| body.len() <= MAX_BODY) else {
            return;
        };
        let body = body.to_vec();
        list.push((url.to_string(), Kept { tag, body }));
        let mut total: usize = list.iter().map(|(_, k)| k.body.len()).sum();
        while list.len() > MAX_ENTRIES || total > MAX_TOTAL {
            total -= list.remove(0).1.body.len();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_store_is_bounded_and_drops_the_oldest() {
        let tags = Etags::default();
        let tag = || Some("t".to_string());
        for i in 0..MAX_ENTRIES + 1 {
            tags.put(&format!("u{i}"), tag(), b"x");
        }
        assert!(tags.get("u0").is_none());
        assert!(tags.get("u1").is_some());
        tags.put("u1", tag(), &vec![0; MAX_BODY + 1]);
        assert!(tags.get("u1").is_none());
        tags.put("u2", None, b"x");
        assert!(tags.get("u2").is_none());
    }
}
