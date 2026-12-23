//! Frein aux essais de clé et limites des appels sans clé, pour un serveur
//! joignable depuis Internet.
//!
//! La source d'une requête est la dernière adresse de `X-Forwarded-For`, posée
//! par le relais (Tailscale Funnel) ; en IPv6, son préfixe /64, qu'un abonné
//! possède en entier. Sans cet en-tête (réseau local), une mauvaise clé ne
//! bloque personne, et les appels sans clé partagent une même limite.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::HeaderMap;

/// Essais ratés tolérés par source et par fenêtre.
const MAX_FAILURES: u32 = 10;
pub const WINDOW: Duration = Duration::from_secs(60);
/// Borne mémoire : au-delà, les fenêtres échues sont oubliées, sinon tout.
const MAX_SOURCES: usize = 4096;

/// Source d'une requête, `None` sans relais.
pub fn source(headers: &HeaderMap) -> Option<String> {
    // Toutes les lignes comptent : le relais ajoute en dernier, le reste vient
    // du client et ne vaut rien.
    let line = headers.get_all("x-forwarded-for").iter().next_back()?;
    let last = line.to_str().ok()?.rsplit(',').next()?.trim();
    Some(match last.parse::<IpAddr>().map(|ip| ip.to_canonical()) {
        Ok(IpAddr::V4(v4)) => v4.to_string(),
        Ok(IpAddr::V6(v6)) => {
            let s = v6.segments();
            Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0).to_string()
        }
        // Illisible : une même source pour tous.
        Err(_) => "?".to_string(),
    })
}

/// Compteur par source sur des fenêtres d'une minute.
pub struct Window {
    max: u32,
    span: Duration,
    sources: Mutex<HashMap<String, (Instant, u32)>>,
}

impl Window {
    pub fn new(max: u32) -> Self {
        Self::over(max, WINDOW)
    }

    /// At most `max` per source in each window of `span`.
    pub fn over(max: u32, span: Duration) -> Self {
        Self {
            max,
            span,
            sources: Mutex::default(),
        }
    }

    /// Frein aux mauvaises clés.
    pub fn failures() -> Self {
        Self::new(MAX_FAILURES)
    }

    pub fn blocked(&self, source: &str, now: Instant) -> bool {
        let map = self.sources.lock().unwrap_or_else(|e| e.into_inner());
        map.get(source)
            .is_some_and(|(start, n)| *n >= self.max && now.duration_since(*start) < self.span)
    }

    pub fn record(&self, source: &str, now: Instant) {
        let mut map = self.sources.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX_SOURCES {
            map.retain(|_, (start, _)| now.duration_since(*start) < self.span);
            if map.len() >= MAX_SOURCES {
                map.clear();
            }
        }
        let entry = map.entry(source.to_string()).or_insert((now, 0));
        if now.duration_since(entry.0) >= self.span {
            *entry = (now, 0);
        }
        entry.1 = entry.1.saturating_add(1);
    }

    /// Compte la requête et dit si elle passe.
    pub fn allow(&self, source: &str, now: Instant) -> bool {
        if self.max == 0 || self.blocked(source, now) {
            return false;
        }
        self.record(source, now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_source_is_blocked_after_ten_failures_and_freed_after_a_minute() {
        let f = Window::failures();
        let t = Instant::now();
        for _ in 0..MAX_FAILURES - 1 {
            f.record("a", t);
        }
        assert!(!f.blocked("a", t));
        f.record("a", t);
        assert!(f.blocked("a", t));
        assert!(!f.blocked("b", t));
        assert!(!f.blocked("a", t + WINDOW));
    }

    #[test]
    fn the_source_is_the_last_forwarded_address_grouped_by_ipv6_prefix() {
        let of = |v: &str| {
            let mut h = HeaderMap::new();
            h.append("x-forwarded-for", v.parse().unwrap());
            source(&h)
        };
        assert_eq!(of("9.9.9.9, 203.0.113.5").as_deref(), Some("203.0.113.5"));
        assert_eq!(of("::ffff:203.0.113.5").as_deref(), Some("203.0.113.5"));
        assert_eq!(
            of("2001:db8:1:2:3:4:5:6").as_deref(),
            Some("2001:db8:1:2::")
        );
        assert_eq!(of("n'importe quoi").as_deref(), Some("?"));
        assert_eq!(source(&HeaderMap::new()), None);
    }

    #[test]
    fn the_table_of_sources_stays_bounded() {
        let f = Window::failures();
        let t = Instant::now();
        for i in 0..MAX_SOURCES + 10 {
            f.record(&i.to_string(), t);
        }
        assert!(f.sources.lock().unwrap().len() <= MAX_SOURCES);
    }
}
