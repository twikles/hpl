//! Pages champion détaillées et duos, calculés par le serveur HPL sur les parties collectées.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Rated, Role, Skill, Tier};

/// Parties d'une durée donnée (tranches de 5 minutes).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DurationPoint {
    /// Borne basse de la tranche, en minutes (15 = moins de 20 min, 40 = 40 min et plus).
    pub from_min: u32,
    pub games: u32,
    pub win_rate: f64,
}

/// Un jour (UTC) du champion dans ce rôle.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DayPoint {
    /// Début du jour, millisecondes depuis l'époque Unix.
    #[ts(type = "number")]
    pub day: u64,
    pub patch: String,
    pub games: u32,
    pub win_rate: f64,
    pub pick_rate: f64,
    pub ban_rate: f64,
}

/// Moyennes du champion que [`crate::RankAverages`] ne donne pas, lues dans les
/// parties collectées. `null` : aucune partie ne porte le chiffre.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionFigures {
    /// CS, or et expérience à 15 minutes.
    pub cs15: Option<f64>,
    pub gold15: Option<f64>,
    pub xp15: Option<f64>,
    /// (Éliminations + assistances) / éliminations de l'équipe.
    pub kill_participation: Option<f64>,
    /// Dégâts aux champions / ceux de l'équipe.
    pub damage_share: Option<f64>,
}

/// Parties qu'il faut à un rang, après un core, pour parler de ce core seul ;
/// en dessous, les chiffres du champion entier prennent le relais.
pub const MIN_AFTER_CORE: u32 = 30;

/// Les objets achetés à un rang, parmi les parties qui y arrivent.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RankItems {
    /// Parties arrivées à ce rang, objets non listés compris.
    pub games: u32,
    pub items: Vec<Rated<u32>>,
}

/// Ce qui s'achète après un core de trois objets.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct AfterCore {
    /// Les trois objets, triés : l'ordre d'achat ne compte pas.
    pub core: Vec<u32>,
    /// Quatrième, cinquième et sixième objets.
    pub ranks: Vec<RankItems>,
}

/// `GET /v1/champion/{id}/details` : tableaux du build, du plus joué au moins joué.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionDetails {
    pub champion_id: u32,
    pub role: Option<Role>,
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    pub games: u32,
    /// Runes (hors fragments) : parties où la rune est prise.
    pub perks: Vec<Rated<u32>>,
    /// Fragments, une liste par ligne (attaque, flexible, défense).
    pub shards: Vec<Vec<Rated<u32>>>,
    pub spells: Vec<Rated<[u32; 2]>>,
    pub skill_orders: Vec<Rated<[Skill; 3]>>,
    pub boots: Vec<Rated<u32>>,
    pub start_items: Vec<Rated<Vec<u32>>>,
    pub item_pairs: Vec<Rated<Vec<u32>>>,
    pub item_triples: Vec<Rated<Vec<u32>>>,
    /// Du premier au sixième objet légendaire acheté (cinquième chez un ancien serveur).
    pub item_slots: Vec<Vec<Rated<u32>>>,
    /// Parties arrivées à chaque rang de `item_slots`. Vide chez un ancien
    /// serveur, comme `after_core`.
    #[serde(default)]
    pub slot_games: Vec<u32>,
    /// Taux de victoire de ces parties : la moyenne à laquelle comparer un objet.
    #[serde(default)]
    pub slot_win_rates: Vec<f64>,
    /// La suite des cores les plus joués, quand assez de parties vont plus loin.
    #[serde(default)]
    pub after_core: Vec<AfterCore>,
    /// Objets légendaires achetés, quelle que soit leur place ; les parties
    /// sur `games`. Vide chez un ancien serveur.
    #[serde(default)]
    pub completed_items: Vec<Rated<u32>>,
    /// Ensembles de quatre et de cinq objets. Vides chez un ancien serveur,
    /// comme les deux listes suivantes.
    #[serde(default)]
    pub item_quads: Vec<Rated<Vec<u32>>>,
    #[serde(default)]
    pub item_quints: Vec<Rated<Vec<u32>>>,
    /// `perks`, séparées selon l'arbre : principal et secondaire.
    #[serde(default)]
    pub primary_perks: Vec<Rated<u32>>,
    #[serde(default)]
    pub secondary_perks: Vec<Rated<u32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub figures: Option<ChampionFigures>,
    pub by_duration: Vec<DurationPoint>,
    /// Les 30 derniers jours avec des parties, du plus ancien au plus récent.
    pub daily: Vec<DayPoint>,
}

impl ChampionDetails {
    /// Objets achetés au rang `slot` (3 : quatrième objet) après `core`, et les
    /// parties sur lesquelles compter leur part : après ce core seul si assez de
    /// parties y arrivent, sinon chez le champion entier. Ni les objets du core ni
    /// ceux de `taken` (pris aux rangs d'avant) ne reviennent.
    pub fn items_after(&self, core: &[u32], taken: &[u32], slot: usize) -> (u32, Vec<Rated<u32>>) {
        let own = self
            .after_core
            .iter()
            .find(|a| a.core.len() == core.len() && core.iter().all(|i| a.core.contains(i)))
            .and_then(|a| a.ranks.get(slot.checked_sub(a.core.len())?))
            .filter(|r| r.games >= MIN_AFTER_CORE);
        if let Some(rank) = own {
            let mut items = worth_showing(&rank.items, rank.games);
            items.retain(|r| !taken.contains(&r.value));
            if !items.is_empty() {
                return (rank.games, items);
            }
        }
        let all = self.item_slots.get(slot).map_or(&[][..], Vec::as_slice);
        let listed = all.iter().map(|r| r.games).sum();
        let games = self.slot_games.get(slot).copied().unwrap_or(listed);
        let mut items = worth_showing(all, games);
        items.retain(|r| !core.contains(&r.value) && !taken.contains(&r.value));
        (games, items)
    }
}

/// Sous 10 parties ou 2 % de `games`, un objet ne dit rien.
fn worth_showing(items: &[Rated<u32>], games: u32) -> Vec<Rated<u32>> {
    items
        .iter()
        .filter(|r| r.games >= 10 && f64::from(r.games) >= f64::from(games) * 0.02)
        .cloned()
        .collect()
}

/// Un allié joué avec le champion.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Synergy {
    pub champion_id: u32,
    pub role: Role,
    pub games: u32,
    /// Winrate des deux champions ensemble.
    pub win_rate: f64,
}

/// `GET /v1/champion/{id}/synergies`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionSynergies {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    /// Alliés avec assez de parties, du meilleur winrate au moins bon.
    pub partners: Vec<Synergy>,
}

/// Une paire de champions alliés sur deux rôles.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DuoPair {
    pub first: u32,
    pub second: u32,
    pub games: u32,
    pub win_rate: f64,
    /// Winrate ensemble moins celui attendu : les écarts à 50 % des deux, additionnés.
    pub synergy: f64,
}

/// `GET /v1/duo?first=&second=`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DuoResponse {
    pub patch: String,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    pub first: Role,
    pub second: Role,
    /// Les paires avec assez de parties, de la meilleure synergie à la moins
    /// bonne ; pour l'ordre seulement, une synergie vue sur peu de parties
    /// compte moins.
    pub pairs: Vec<DuoPair>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rated(value: u32, games: u32) -> Rated<u32> {
        Rated {
            value,
            games,
            win_rate: 0.5,
        }
    }

    fn details(after: u32) -> ChampionDetails {
        ChampionDetails {
            games: 10_000,
            item_slots: vec![vec![], vec![], vec![], vec![rated(3, 300), rated(7, 200)]],
            slot_games: vec![0, 0, 0, 900],
            after_core: vec![AfterCore {
                core: vec![1, 2, 3],
                ranks: vec![RankItems {
                    games: after,
                    items: vec![rated(8, after / 2), rated(9, 4)],
                }],
            }],
            ..Default::default()
        }
    }

    fn ids(details: &ChampionDetails, core: &[u32]) -> (u32, Vec<u32>) {
        let (games, items) = details.items_after(core, &[], 3);
        (games, items.iter().map(|r| r.value).collect())
    }

    #[test]
    fn items_follow_their_own_core_when_enough_games_do() {
        // Whatever the order; an item seen four times is left out.
        assert_eq!(ids(&details(40), &[3, 1, 2]), (40, vec![8]));
        // Too few games, or another core: the whole champion, own items aside.
        assert_eq!(ids(&details(29), &[3, 1, 2]), (900, vec![7]));
        assert_eq!(ids(&details(40), &[1, 2, 4]), (900, vec![3, 7]));
        assert_eq!(details(40).items_after(&[1, 2, 3], &[], 5), (0, vec![]));
        // Its only follower already bought: the whole champion again.
        let (_, items) = details(40).items_after(&[1, 2, 3], &[8, 3], 3);
        assert_eq!(items.iter().map(|r| r.value).collect::<Vec<_>>(), [7]);
    }

    #[test]
    fn an_older_server_counts_the_listed_items() {
        let mut old = details(40);
        old.slot_games.clear();
        old.after_core.clear();
        assert_eq!(ids(&old, &[1, 2, 4]), (500, vec![3, 7]));
    }
}
