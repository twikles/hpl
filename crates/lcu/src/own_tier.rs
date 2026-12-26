//! Palier retenu pour le rang « Auto ». Une remise à zéro des rangs fait
//! tomber d'un coup le palier visible : les stats de ce palier ne
//! ressembleraient plus aux parties du joueur. Le palier d'avant sert donc
//! jusqu'à ce que le rang visible revienne à un palier de lui.

use std::collections::BTreeMap;
use std::path::Path;

use hpl_shared::Tier;
use serde::{Deserialize, Serialize};

/// Au-delà, le palier visible est cru même s'il est resté bien plus bas.
const HELD_FOR_MS: u64 = 60 * 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Kept {
    tier: Tier,
    /// Première lecture bien plus basse que `tier` ; `None` : pas de chute.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dropped_at_ms: Option<u64>,
}

/// Une rétrogradation ordinaire fait descendre d'un seul palier : plus bas, ou
/// plus de rang du tout, c'est une remise à zéro.
fn follow(kept: Option<Kept>, read: Option<Tier>, now_ms: u64) -> Option<Kept> {
    let fresh = read.map(|tier| Kept {
        tier,
        dropped_at_ms: None,
    });
    let Some(before) = kept else { return fresh };
    if read.is_some_and(|t| t.rank() + 1 >= before.tier.rank()) {
        return fresh;
    }
    let since = before.dropped_at_ms.unwrap_or(now_ms);
    if now_ms.saturating_sub(since) > HELD_FOR_MS {
        return fresh;
    }
    Some(Kept {
        dropped_at_ms: Some(since),
        ..before
    })
}

/// Palier à prendre pour `account` (puuid) qui vient de lire `read`, retenu
/// dans `path`. Sans compte ni fichier, celui qui vient d'être lu.
pub fn settle(path: Option<&Path>, account: &str, read: Option<Tier>, now_ms: u64) -> Option<Tier> {
    let Some(path) = path.filter(|_| !account.is_empty()) else {
        return read;
    };
    // Relu à chaque fois : « Réinitialiser les données locales » l'efface.
    let mut all: BTreeMap<String, Kept> = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let before = all.get(account).copied();
    let after = follow(before, read, now_ms);
    if after != before {
        match after {
            Some(kept) => all.insert(account.to_string(), kept),
            None => all.remove(account),
        };
        let written = serde_json::to_vec(&all)
            .map_err(std::io::Error::other)
            .and_then(|bytes| std::fs::write(path, bytes));
        if let Err(e) = written {
            tracing::warn!("palier du joueur non écrit : {e}");
        }
    }
    after.map(|k| k.tier)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 86_400_000;

    fn play(reads: &[(Option<Tier>, u64)]) -> Vec<Option<Tier>> {
        let mut kept = None;
        reads
            .iter()
            .map(|&(read, day)| {
                kept = follow(kept, read, day * DAY);
                kept.map(|k| k.tier)
            })
            .collect()
    }

    #[test]
    fn a_reset_keeps_the_tier_until_the_climb_is_nearly_done() {
        use Tier::*;
        assert_eq!(
            play(&[
                (Some(Gold), 0),
                (None, 1),
                (Some(Iron), 2),
                (Some(Bronze), 9),
                (Some(Silver), 20),
                (Some(Gold), 30),
            ]),
            [Gold, Gold, Gold, Gold, Silver, Gold].map(Some)
        );
    }

    #[test]
    fn ordinary_moves_are_followed() {
        use Tier::*;
        let reads = [Gold, Silver, Bronze, Iron, Bronze, Emerald].map(|t| (Some(t), 0));
        assert_eq!(play(&reads), reads.map(|(t, _)| t));
        assert_eq!(play(&[(None, 0), (Some(Iron), 1)]), [None, Some(Iron)]);
    }

    #[test]
    fn a_lasting_drop_ends_up_followed() {
        use Tier::*;
        assert_eq!(
            play(&[
                (Some(Gold), 0),
                (Some(Iron), 1),
                (Some(Iron), 61),
                (Some(Iron), 62)
            ]),
            [Gold, Gold, Gold, Iron].map(Some)
        );
        assert_eq!(play(&[(Some(Gold), 0), (None, 1), (None, 62)])[2], None);
    }

    #[test]
    fn kept_per_account_across_restarts_until_erased() {
        let path = std::env::temp_dir().join(format!("hpl-own-tier-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let at = Some(path.as_path());
        assert_eq!(settle(at, "a", Some(Tier::Gold), 1), Some(Tier::Gold));
        assert_eq!(settle(at, "a", Some(Tier::Iron), 2), Some(Tier::Gold));
        assert_eq!(settle(at, "b", Some(Tier::Iron), 2), Some(Tier::Iron));
        assert_eq!(settle(at, "", Some(Tier::Iron), 2), Some(Tier::Iron));
        std::fs::write(&path, "abîmé").unwrap();
        assert_eq!(settle(at, "a", Some(Tier::Iron), 3), Some(Tier::Iron));
        std::fs::remove_file(&path).unwrap();
    }
}
