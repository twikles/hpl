//! Derniers builds reçus du serveur, gardés pour les jours où il ne répond pas.

use std::path::PathBuf;

use hpl_shared::{ChampionStats, Region, Role, TierRange};
use serde::{Deserialize, Serialize};

/// Builds gardés ; au-delà, le plus ancien part.
const MAX: usize = 120;

#[derive(Serialize, Deserialize)]
struct Entry {
    key: String,
    stats: ChampionStats,
}

#[derive(Default)]
pub struct StatsCache {
    path: Option<PathBuf>,
    /// Du plus ancien au plus récent.
    entries: Vec<Entry>,
}

fn key(region: Region, champion: u32, role: Option<Role>, bracket: TierRange) -> String {
    // EUW keys are the ones written before regions: the kept builds still serve.
    let region = match region {
        Region::Euw => "",
        Region::Kr => "kr:",
    };
    format!(
        "{region}{champion}:{role:?}:{:?}:{:?}",
        bracket.min, bracket.max
    )
}

impl StatsCache {
    /// `path` absent : en mémoire seulement. Un fichier illisible est ignoré.
    pub fn open(path: Option<PathBuf>) -> Self {
        let entries = path
            .as_deref()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self { path, entries }
    }

    pub fn get(
        &self,
        region: Region,
        champion: u32,
        role: Option<Role>,
        bracket: TierRange,
    ) -> Option<ChampionStats> {
        let key = key(region, champion, role, bracket);
        self.entries
            .iter()
            .find(|e| e.key == key)
            .map(|e| e.stats.clone())
    }

    pub fn put(
        &mut self,
        region: Region,
        role: Option<Role>,
        bracket: TierRange,
        stats: &ChampionStats,
    ) {
        let key = key(region, stats.champion_id, role, bracket);
        self.entries.retain(|e| e.key != key);
        self.entries.push(Entry {
            key,
            stats: stats.clone(),
        });
        if self.entries.len() > MAX {
            self.entries.remove(0);
        }
        let Some(path) = &self.path else { return };
        let written = serde_json::to_vec(&self.entries)
            .map_err(std::io::Error::other)
            .and_then(|bytes| std::fs::write(path, bytes));
        if let Err(e) = written {
            tracing::warn!("cache des builds non écrit : {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::Bracket;

    #[test]
    fn a_build_survives_a_restart_and_a_broken_file_is_ignored() {
        let dir = std::env::temp_dir().join(format!("hpl-cache-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("builds.json");
        std::fs::write(&path, b"not json").unwrap();
        let mut cache = StatsCache::open(Some(path.clone()));
        let bracket: TierRange = Bracket::Gold.into();
        assert!(cache.get(Region::Euw, 103, None, bracket).is_none());
        let stats: ChampionStats =
            serde_json::from_str(include_str!("../tests/fixtures/build.json")).unwrap();
        cache.put(Region::Euw, None, bracket, &stats);
        let again = StatsCache::open(Some(path));
        assert_eq!(
            again.get(Region::Euw, stats.champion_id, None, bracket),
            Some(stats.clone())
        );
        assert!(again
            .get(Region::Euw, stats.champion_id, Some(Role::Top), bracket)
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn each_region_keeps_its_own_builds() {
        let mut cache = StatsCache::open(None);
        let bracket: TierRange = Bracket::Gold.into();
        let stats: ChampionStats =
            serde_json::from_str(include_str!("../tests/fixtures/build.json")).unwrap();
        cache.put(Region::Kr, None, bracket, &stats);
        let id = stats.champion_id;
        assert!(cache.get(Region::Euw, id, None, bracket).is_none());
        assert_eq!(cache.get(Region::Kr, id, None, bracket), Some(stats));
    }
}
