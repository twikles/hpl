//! Contres en sélection : les duels fiables d'un adversaire de voie (serveur)
//! et le choix des trois à montrer (ici, sur le PC : les champions joués et
//! possédés ne partent jamais au serveur).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, ChampionSummary, Role, Tier};

/// Parties minimum d'un duel pour être montré.
pub const COUNTER_MIN_GAMES: u32 = 50;
/// Contres montrés au plus.
pub const COUNTER_PICKS: usize = 3;
/// Places au plus pour les champions du joueur.
pub const COUNTER_MINE: usize = 2;
/// Parties récentes à partir desquelles un champion est « à soi ».
pub const COUNTER_MINE_GAMES: u32 = 2;

/// Première étape à laquelle un duel atteint [`COUNTER_MIN_GAMES`] parties.
/// L'ordre des variantes est celui de l'élargissement.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum CounterStep {
    /// Tranche choisie, patch actuel.
    Tier,
    /// Tous les rangs, patch actuel.
    AllRanks,
    /// Tous les rangs, patch actuel et précédent réunis.
    TwoPatches,
}

/// Un champion contre l'adversaire : ses parties et victoires à l'étape `step`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CounterDuel {
    pub champion_id: u32,
    pub games: u32,
    pub wins: u32,
    pub win_rate: f64,
    pub step: CounterStep,
}

impl CounterDuel {
    pub fn new(champion_id: u32, games: u32, wins: u32, step: CounterStep) -> Self {
        let win_rate = f64::from(wins) / f64::from(games.max(1));
        Self {
            champion_id,
            games,
            wins,
            win_rate,
            step,
        }
    }

    /// Plus de 50 % de victoires, sur assez de parties.
    pub fn favorable(&self) -> bool {
        self.games >= COUNTER_MIN_GAMES && u64::from(self.wins) * 2 > u64::from(self.games)
    }
}

/// `GET /v1/champion/{id}/counters` : `champion_id` est l'adversaire. Tous les
/// duels de la voie qui atteignent le seuil, favorables ou non.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CountersResponse {
    pub champion_id: u32,
    pub role: Role,
    pub bracket: Bracket,
    pub bracket_max: Option<Tier>,
    pub patch: String,
    /// Patch ajouté à l'étape `TwoPatches` ; `None` s'il n'y en a pas.
    pub previous_patch: Option<String>,
    pub duels: Vec<CounterDuel>,
}

/// Ce que l'écran affiche pendant la sélection.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CounterAdvice {
    pub opponent_id: u32,
    pub role: Role,
    /// 0 à 3 contres, les champions du joueur d'abord.
    pub picks: Vec<CounterPick>,
    /// Le duel du champion verrouillé par le joueur, s'il est connu.
    pub locked: Option<CounterDuel>,
    /// `false` : le client n'a pas dit quels champions sont jouables, les
    /// champions non possédés ne sont pas exclus.
    pub owned_checked: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CounterPick {
    pub duel: CounterDuel,
    /// Champion du joueur.
    pub mine: bool,
}

/// Champions « à soi » d'après les parties récentes.
pub fn my_champions(recent: &[ChampionSummary]) -> Vec<u32> {
    recent
        .iter()
        .filter(|c| c.games >= COUNTER_MINE_GAMES)
        .map(|c| c.champion_id)
        .collect()
}

/// Les contres à montrer. `excluded` : bannis et pris ; `pickable` : champions
/// que le joueur peut choisir (`None` = inconnu) ; `mine` : les siens.
pub fn select_counters(
    duels: &[CounterDuel],
    excluded: &[u32],
    pickable: Option<&[u32]>,
    mine: &[u32],
) -> Vec<CounterPick> {
    let mut usable: Vec<&CounterDuel> = duels
        .iter()
        .filter(|d| {
            d.favorable()
                && !excluded.contains(&d.champion_id)
                && pickable.is_none_or(|p| p.contains(&d.champion_id))
        })
        .collect();
    // Taux corrigé, comparé en entiers : (v+25)/(p+50).
    usable.sort_by(|a, b| {
        let score = |d: &CounterDuel, other: &CounterDuel| {
            (u64::from(d.wins) + 25) * (u64::from(other.games) + 50)
        };
        score(b, a)
            .cmp(&score(a, b))
            .then(b.games.cmp(&a.games))
            .then(a.champion_id.cmp(&b.champion_id))
    });
    let mut picks = Vec::new();
    for widest in [
        CounterStep::Tier,
        CounterStep::AllRanks,
        CounterStep::TwoPatches,
    ] {
        let within = || usable.iter().filter(|d| d.step <= widest);
        let own = within()
            .filter(|d| mine.contains(&d.champion_id))
            .take(COUNTER_MINE)
            .map(|d| (**d, true));
        let others = within()
            .filter(|d| !mine.contains(&d.champion_id))
            .map(|d| (**d, false));
        picks = own
            .chain(others)
            .take(COUNTER_PICKS)
            .map(|(duel, mine)| CounterPick { duel, mine })
            .collect();
        if picks.len() == COUNTER_PICKS {
            break;
        }
    }
    picks
}

#[cfg(test)]
mod tests {
    use super::*;
    use CounterStep::{AllRanks, Tier as InTier, TwoPatches};

    fn duel(id: u32, games: u32, wins: u32, step: CounterStep) -> CounterDuel {
        CounterDuel::new(id, games, wins, step)
    }

    fn ids(picks: &[CounterPick]) -> Vec<(u32, bool)> {
        picks.iter().map(|p| (p.duel.champion_id, p.mine)).collect()
    }

    #[test]
    fn only_duels_above_half_with_enough_games() {
        let duels = [
            duel(1, 100, 50, InTier), // 50 % : non
            duel(2, 49, 40, InTier),  // trop peu
            duel(3, 50, 26, InTier),
        ];
        assert_eq!(ids(&select_counters(&duels, &[], None, &[])), [(3, false)]);
    }

    #[test]
    fn ranked_by_corrected_rate() {
        // 1 : 70 % sur 50 -> (35+25)/100 = 0,600 ; 2 : 62 % sur 1000 -> 0,614.
        let duels = [
            duel(1, 50, 35, InTier),
            duel(2, 1000, 620, InTier),
            duel(3, 200, 110, InTier),
        ];
        let picks = select_counters(&duels, &[], None, &[]);
        assert_eq!(ids(&picks), [(2, false), (1, false), (3, false)]);
        assert!((picks[0].duel.win_rate - 0.62).abs() < 1e-9);
    }

    #[test]
    fn two_places_at_most_for_my_champions_first() {
        let duels = [
            duel(1, 100, 70, InTier),
            duel(2, 100, 65, InTier),
            duel(3, 100, 55, InTier),
            duel(4, 100, 54, InTier),
            duel(5, 100, 53, InTier),
        ];
        let picks = select_counters(&duels, &[], None, &[3, 4, 5]);
        assert_eq!(ids(&picks), [(3, true), (4, true), (1, false)]);
        // Un champion à soi défavorable ne prend pas de place.
        let duels = [duel(1, 100, 70, InTier), duel(9, 100, 40, InTier)];
        assert_eq!(ids(&select_counters(&duels, &[], None, &[9])), [(1, false)]);
    }

    #[test]
    fn widens_only_while_counters_are_missing_after_filtering() {
        let duels = [
            duel(1, 100, 60, InTier),
            duel(2, 100, 59, InTier),
            duel(3, 100, 58, InTier),
            duel(4, 100, 90, AllRanks),
            duel(5, 100, 95, TwoPatches),
        ];
        // Trois à l'étape de la tranche : rien d'élargi, même meilleur.
        let picks = select_counters(&duels, &[], None, &[4]);
        assert_eq!(ids(&picks), [(1, false), (2, false), (3, false)]);
        // Un banni : on passe à tous les rangs, pas aux deux patchs.
        let picks = select_counters(&duels, &[2], None, &[]);
        assert_eq!(ids(&picks), [(4, false), (1, false), (3, false)]);
        assert_eq!(picks[0].duel.step, AllRanks);
        // Deux exclus : jusqu'aux deux patchs.
        let picks = select_counters(&duels, &[2, 3], None, &[]);
        assert_eq!(ids(&picks), [(5, false), (4, false), (1, false)]);
    }

    #[test]
    fn three_of_mine_alone_still_count_as_two() {
        let duels = [
            duel(1, 100, 60, InTier),
            duel(2, 100, 59, InTier),
            duel(3, 100, 58, InTier),
            duel(4, 100, 57, AllRanks),
        ];
        // Deux places pour les siens : il en manque une, on élargit.
        let picks = select_counters(&duels, &[], None, &[1, 2, 3]);
        assert_eq!(ids(&picks), [(1, true), (2, true), (4, false)]);
    }

    #[test]
    fn excluded_and_not_pickable_never_show_and_nothing_fills_in() {
        let duels = [
            duel(1, 100, 60, InTier),
            duel(2, 100, 59, InTier),
            duel(3, 100, 58, InTier),
        ];
        let picks = select_counters(&duels, &[1], Some(&[1, 3]), &[2]);
        assert_eq!(ids(&picks), [(3, false)]);
        assert!(select_counters(&[], &[], None, &[1]).is_empty());
    }

    #[test]
    fn mine_means_played_at_least_twice_recently() {
        let champ = |id, games| ChampionSummary {
            champion_id: id,
            champion_name: String::new(),
            games,
            wins: 0,
            kills: 0,
            deaths: 0,
            assists: 0,
        };
        assert_eq!(
            my_champions(&[champ(1, 5), champ(2, 1), champ(3, 2)]),
            [1, 3]
        );
    }
}
