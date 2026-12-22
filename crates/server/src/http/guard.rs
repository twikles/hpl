//! Frein aux essais de clé, pour un serveur joignable depuis Internet.
//!
//! La source d'une requête est la dernière adresse de `X-Forwarded-For`, posée
//! par le relais (Tailscale Funnel). Sans cet en-tête (réseau local), rien
//! n'est bloqué : une mauvaise clé chez l'un ne coupe pas les autres.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Essais ratés tolérés par source et par fenêtre.
const MAX_FAILURES: u32 = 10;
const WINDOW: Duration = Duration::from_secs(60);
/// Borne mémoire : au-delà, les fenêtres échues sont oubliées, sinon tout.
const MAX_SOURCES: usize = 4096;

#[derive(Default)]
pub struct Failures(Mutex<HashMap<String, (Instant, u32)>>);

impl Failures {
    pub fn blocked(&self, source: &str, now: Instant) -> bool {
        let map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        map.get(source)
            .is_some_and(|(start, n)| *n >= MAX_FAILURES && now.duration_since(*start) < WINDOW)
    }

    pub fn record(&self, source: &str, now: Instant) {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX_SOURCES {
            map.retain(|_, (start, _)| now.duration_since(*start) < WINDOW);
            if map.len() >= MAX_SOURCES {
                map.clear();
            }
        }
        let entry = map.entry(source.to_string()).or_insert((now, 0));
        if now.duration_since(entry.0) >= WINDOW {
            *entry = (now, 0);
        }
        entry.1 += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_source_is_blocked_after_ten_failures_and_freed_after_a_minute() {
        let f = Failures::default();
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
    fn the_table_of_sources_stays_bounded() {
        let f = Failures::default();
        let t = Instant::now();
        for i in 0..MAX_SOURCES + 10 {
            f.record(&i.to_string(), t);
        }
        assert!(f.0.lock().unwrap().len() <= MAX_SOURCES);
    }
}
