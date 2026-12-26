//! Statistiques de champion servies par le serveur HPL.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Role, Tier};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Skill {
    Q,
    W,
    E,
    R,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RunePage {
    pub primary_style_id: u32,
    pub sub_style_id: u32,
    /// 6 runes.
    pub perk_ids: Vec<u32>,
    /// 3 fragments.
    pub shard_ids: Vec<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Rated<T> {
    pub value: T,
    pub games: u32,
    pub win_rate: f64,
}

/// Un build complet : tous ses chiffres portent sur les mêmes parties.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct BuildOption {
    /// Page de runes la plus jouée de ces parties.
    pub runes: RunePage,
    /// Cœur de trois objets le plus joué de ces parties.
    pub core: Vec<u32>,
    pub games: u32,
    pub win_rate: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionStats {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    pub from_previous_patch: bool,
    pub low_data: bool,
    pub games: u32,
    pub win_rate: f64,
    pub pick_rate: f64,
    pub ban_rate: f64,
    pub runes: Rated<RunePage>,
    pub spells: Rated<[u32; 2]>,
    pub start_items: Rated<Vec<u32>>,
    pub core_items: Rated<Vec<u32>>,
    /// Taux de victoire du champion sur les parties à trois objets, celles
    /// dont viennent les cœurs et les builds : leur point de comparaison,
    /// plus haut que `win_rate` (elles durent plus et tournent mieux).
    /// Absent sans telle partie, ou chez un serveur d'avant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub core_baseline: Option<f64>,
    pub core_timings_min: Vec<u32>,
    pub boots: Option<Rated<u32>>,
    /// 11 premiers niveaux.
    pub skill_path: Rated<Vec<Skill>>,
    pub skill_max_order: [Skill; 3],
    /// Tranche de rang des parties agrégées. Absent chez un serveur d'avant
    /// les tranches, dont les stats sont Diamant+.
    #[serde(default)]
    pub bracket: Bracket,
    /// Palier maximum inclus de la tranche (Auto), `null` sans borne. Absent
    /// chez un serveur qui ne connaît pas les bornes : sa tranche est alors
    /// bien « `bracket` et au-dessus ».
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Pages de runes les plus jouées (3 au plus, les plus jouées d'abord).
    /// `runes` reste la page recommandée, celle que l'import automatique pose.
    /// Vide chez un serveur d'avant les variantes.
    #[serde(default)]
    pub rune_variants: Vec<Rated<RunePage>>,
    /// Suites de 3 objets (3 au plus), chacune avec les chiffres de ses seules
    /// parties, quel que soit l'ordre d'achat : celle de `core_items` d'abord,
    /// puis les plus jouées. Un ancien serveur compte chaque ordre à part et ne
    /// met pas celle de `core_items` en tête.
    #[serde(default)]
    pub core_variants: Vec<Rated<Vec<u32>>>,
    /// Builds complets (rune clé et premier objet du cœur) : d'abord celui de la
    /// rune clé la plus jouée, puis par nombre de parties, 3 au plus. Le premier
    /// est aussi `runes` et `core_items`. Vide chez un serveur d'avant les builds.
    #[serde(default)]
    pub builds: Vec<BuildOption>,
    /// Répartition des parties du champion par rôle (tous rôles de la tranche
    /// et du patch), la plus jouée d'abord. Vide chez un ancien serveur.
    #[serde(default)]
    pub role_share: Vec<RoleShare>,
    /// Présent quand le build (runes, sorts, objets, sorts montés) est celui
    /// joué contre cet adversaire de voie ; les autres chiffres restent ceux
    /// du champion.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub versus: Option<Versus>,
}

/// Adversaire de voie d'un build, et les parties qui le composent.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Versus {
    pub champion_id: u32,
    pub games: u32,
    /// `Some(true)` : trop peu de duels dans la tranche, comptés à tous les rangs
    /// (dit par l'application, pas par le serveur).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub all_ranks: Option<bool>,
}

/// Part d'un rôle dans les parties d'un champion.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RoleShare {
    pub role: Role,
    pub games: u32,
    /// Part des parties du champion, entre 0 et 1.
    pub share: f64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum CrawlerStatus {
    Ok,
    AuthError,
    RateLimited,
    Idle,
}

/// Un ennui du serveur, à montrer discrètement.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ServerAlert {
    RiotKeyRefused,
    CollectStalled,
    DiskLow,
    BackupFailed,
    /// Envoyé par un serveur plus récent.
    Unknown,
}

/// Un ennui inconnu d'une appli plus ancienne devient `Unknown` au lieu de
/// faire échouer toute la réponse.
impl<'de> Deserialize<'de> for ServerAlert {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(match String::deserialize(d)?.as_str() {
            "riot_key_refused" => Self::RiotKeyRefused,
            "collect_stalled" => Self::CollectStalled,
            "disk_low" => Self::DiskLow,
            "backup_failed" => Self::BackupFailed,
            _ => Self::Unknown,
        })
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CrawlerInfo {
    pub status: CrawlerStatus,
    pub last_match_at: Option<String>,
    /// Parties dont le début date de moins de 24 h et qui sont stockées.
    /// Absent chez un serveur d'avant la mesure du débit.
    #[serde(default)]
    #[ts(type = "number")]
    pub matches_stored_24h: u64,
    /// Appels Riot de la dernière heure, par usage. Absent chez un ancien serveur.
    #[serde(default)]
    pub calls_last_hour: CallsPerUsage,
    /// Joueurs jamais explorés, par rang. Absent chez un ancien serveur.
    #[serde(default)]
    pub pending_players: Vec<PendingPlayers>,
    /// Joueurs explorés depuis le démarrage du serveur.
    #[serde(default)]
    #[ts(type = "number")]
    pub players_crawled: u64,
    /// Parties stockées depuis le démarrage du serveur.
    #[serde(default)]
    #[ts(type = "number")]
    pub matches_stored: u64,
    /// Parties vues puis écartées (autre file, autre patch) depuis le démarrage.
    #[serde(default)]
    #[ts(type = "number")]
    pub matches_skipped: u64,
    /// Ennuis en cours. Absent chez un ancien serveur.
    #[serde(default)]
    pub alerts: Vec<ServerAlert>,
}

/// Appels Riot d'une heure glissante, par usage de la clé.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CallsPerUsage {
    /// Exploration de fond (crawler, rafraîchissement des LP).
    #[ts(type = "number")]
    pub crawler: u64,
    /// Requêtes déclenchées par un joueur.
    #[ts(type = "number")]
    pub players: u64,
}

/// Joueurs d'un rang qui n'ont encore jamais été explorés.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PendingPlayers {
    pub tier: Tier,
    #[ts(type = "number")]
    pub count: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MetaResponse {
    pub patch: String,
    pub region: String,
    /// Parties du patch, tous rangs confondus.
    #[ts(type = "number")]
    pub total_matches: u64,
    pub crawler: CrawlerInfo,
    /// Parties du patch par tranche (chaque tranche inclut les rangs au-dessus).
    #[serde(default)]
    #[ts(as = "std::collections::BTreeMap<Bracket, u32>")]
    pub bracket_matches: std::collections::BTreeMap<Bracket, u64>,
}

/// Complète un début de parcours de compétences jusqu'au niveau 18.
///
/// R aux niveaux 6/11/16 (tant qu'il a moins de 3 points), sinon la première
/// compétence de `max_order` qui a moins de 5 points.
pub fn complete_skill_path(prefix: &[Skill], max_order: [Skill; 3]) -> Vec<Skill> {
    let mut path: Vec<Skill> = prefix.to_vec();
    let count = |path: &[Skill], s: Skill| path.iter().filter(|x| **x == s).count();
    while path.len() < 18 {
        let level = path.len() + 1;
        let next = if matches!(level, 6 | 11 | 16) && count(&path, Skill::R) < 3 {
            Skill::R
        } else {
            max_order
                .iter()
                .copied()
                .find(|s| count(&path, *s) < 5)
                .unwrap_or(max_order[0])
        };
        path.push(next);
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skill_path_completion() {
        use Skill::*;
        let p = complete_skill_path(&[Q, W, E, Q, Q, R, Q, E, Q, E, R], [Q, E, W]);
        assert_eq!(
            p.iter().map(|s| format!("{s:?}")).collect::<String>(),
            "QWEQQRQEQEREEWWRWW"
        );
        let p = complete_skill_path(&[], [Q, W, E]);
        assert_eq!(p.len(), 18);
        for i in [5, 10, 15] {
            assert_eq!(p[i], R);
        }
        assert_eq!(p.iter().filter(|s| **s == Q).count(), 5);
    }

    fn sample_stats() -> ChampionStats {
        fn rated<T>(value: T) -> Rated<T> {
            Rated {
                value,
                games: 10,
                win_rate: 0.5,
            }
        }
        ChampionStats {
            champion_id: 103,
            role: Role::Mid,
            patch: "14.1".into(),
            from_previous_patch: false,
            low_data: false,
            games: 100,
            win_rate: 0.52,
            pick_rate: 0.1,
            ban_rate: 0.05,
            runes: rated(RunePage {
                primary_style_id: 8100,
                sub_style_id: 8200,
                perk_ids: vec![1, 2, 3, 4, 5, 6],
                shard_ids: vec![7, 8, 9],
            }),
            spells: rated([4, 14]),
            start_items: rated(vec![1056]),
            core_items: rated(vec![6655]),
            core_baseline: None,
            core_timings_min: vec![10],
            boots: None,
            skill_path: rated(vec![Skill::Q]),
            skill_max_order: [Skill::Q, Skill::E, Skill::W],
            bracket: Bracket::Gold,
            bracket_max: None,
            rune_variants: vec![],
            core_variants: vec![],
            builds: Vec::new(),
            role_share: vec![],
            versus: None,
        }
    }

    #[test]
    fn crawler_info_from_an_older_server_reads_with_defaults() {
        let old = r#"{"status":"ok","lastMatchAt":null}"#;
        let info: CrawlerInfo = serde_json::from_str(old).unwrap();
        assert_eq!(info.matches_stored_24h, 0);
        assert_eq!(info.calls_last_hour, CallsPerUsage::default());
        assert!(info.pending_players.is_empty());
    }

    #[test]
    fn wire_format() {
        assert_eq!(serde_json::to_string(&Role::Adc).unwrap(), "\"adc\"");
        let s = sample_stats();
        let j = serde_json::to_string(&s).unwrap();
        assert!(j.contains("\"bracket\":\"GOLD\""), "{j}");
        assert!(j.contains("\"championId\":103"));
        assert!(j.contains("\"fromPreviousPatch\":false"));
        assert!(j.contains("\"skillMaxOrder\":[\"Q\",\"E\",\"W\"]"));
        let back: ChampionStats = serde_json::from_str(&j).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn core_baseline_is_absent_when_unknown_and_reads_from_both_ages() {
        let mut s = sample_stats();
        let j = serde_json::to_value(&s).unwrap();
        assert!(j.get("coreBaseline").is_none(), "{j}");
        let back: ChampionStats = serde_json::from_value(j).unwrap();
        assert_eq!(back.core_baseline, None);
        s.core_baseline = Some(0.556);
        let j = serde_json::to_string(&s).unwrap();
        assert!(j.contains("\"coreBaseline\":0.556"), "{j}");
        assert_eq!(serde_json::from_str::<ChampionStats>(&j).unwrap(), s);
    }

    #[test]
    fn champion_stats_bracket_defaults_to_diamond() {
        // Servers older than the brackets send no `bracket`: their data is Diamant+.
        let mut v = serde_json::to_value(sample_stats()).unwrap();
        v.as_object_mut().unwrap().remove("bracket");
        v.as_object_mut().unwrap().remove("bracketMax");
        let back: ChampionStats = serde_json::from_value(v).unwrap();
        assert_eq!(back.bracket, Bracket::Diamond);
        assert_eq!(back.bracket_max, None);
    }

    #[test]
    fn champion_stats_from_an_older_server_has_no_variants() {
        let mut v = serde_json::to_value(sample_stats()).unwrap();
        for k in ["runeVariants", "coreVariants", "roleShare"] {
            v.as_object_mut().unwrap().remove(k);
        }
        let back: ChampionStats = serde_json::from_value(v).unwrap();
        assert!(back.rune_variants.is_empty());
        assert!(back.core_variants.is_empty());
        assert!(back.role_share.is_empty());
    }
}
