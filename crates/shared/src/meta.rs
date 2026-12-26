//! Méta du patch servie par le serveur HPL : tier list (et, plus tard, accueil).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Role, Tier};

/// Rang d'un champion dans sa liste (rôle × tranche), du meilleur au moins bon.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum TierGrade {
    /// Au-dessus de `S`, pour quelques champions par voie ; envoyé seulement à
    /// une application qui le demande (`splus=1`).
    #[serde(rename = "S+")]
    SPlus,
    S,
    A,
    B,
    C,
    D,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct TierEntry {
    pub champion_id: u32,
    pub role: Role,
    pub games: u32,
    pub win_rate: f64,
    /// Parties où le champion est joué dans ce rôle / parties de la tranche.
    pub pick_rate: f64,
    /// Parties où le champion est banni / parties de la tranche.
    pub ban_rate: f64,
    pub grade: TierGrade,
    /// Note HPL (borne basse de Wilson du winrate + pondération du pickrate).
    pub score: f64,
    /// Écart de winrate avec le patch précédent ; `null` sans patch précédent
    /// exploitable.
    #[serde(default)]
    pub win_rate_delta: Option<f64>,
    /// Écart de pickrate avec le patch précédent ; `null` comme ci-dessus.
    #[serde(default)]
    pub pick_rate_delta: Option<f64>,
    /// Couple champion/rôle trop peu joué pour le classement, ajouté à la demande.
    #[serde(default)]
    pub off_meta: bool,
    /// Parties du champion jouées sur cette voie / ses parties, toutes voies
    /// comprises ; `null` d'un ancien serveur.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub lane_share: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct TierListResponse {
    pub patch: String,
    #[serde(default)]
    pub previous_patch: Option<String>,
    /// Le patch le plus récent : `patch` peut être celui d'avant tant que le
    /// nouveau est trop maigre. `null` sur une période ou d'un ancien serveur.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub latest_patch: Option<String>,
    /// `null` : tous les rôles.
    #[serde(default)]
    pub role: Option<Role>,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties du patch dans la tranche.
    #[ts(type = "number")]
    pub matches: u64,
    /// Meilleurs d'abord ; champions sous le minimum de parties exclus.
    pub entries: Vec<TierEntry>,
    /// Période demandée (`days`) ; `null` : la réponse est celle d'un patch.
    /// Sur une période, `patch` est vide et il n'y a pas d'écart.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub days: Option<u32>,
    /// Début RÉEL des parties comptées (millisecondes) : la base peut couvrir
    /// moins que la période. `null` sans partie ou sans période.
    #[serde(default)]
    #[ts(optional, type = "number | null")]
    pub since_ms: Option<i64>,
}

/// Les meilleurs champions d'un rôle (accueil).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RoleTop {
    pub role: Role,
    pub entries: Vec<TierEntry>,
}

/// Un champion parmi les plus bannis.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct BannedChampion {
    pub champion_id: u32,
    /// Parties où il est banni / parties de la tranche.
    pub ban_rate: f64,
    #[ts(type = "number")]
    pub bans: u64,
}

/// `GET /v1/home` : tout l'accueil en un appel.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct HomeResponse {
    pub patch: String,
    #[serde(default)]
    pub previous_patch: Option<String>,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties du patch dans la tranche.
    #[ts(type = "number")]
    pub matches: u64,
    /// Parties du patch, tous rangs confondus.
    #[ts(type = "number")]
    pub total_matches: u64,
    pub crawler: crate::CrawlerInfo,
    /// Top 3 de chaque rôle (rôles sans champion suffisamment joué absents).
    #[serde(default)]
    pub top_by_role: Vec<RoleTop>,
    /// Les plus fortes hausses de winrate depuis le patch précédent.
    #[serde(default)]
    pub rising: Vec<TierEntry>,
    /// Les plus fortes baisses de winrate depuis le patch précédent.
    #[serde(default)]
    pub falling: Vec<TierEntry>,
    #[serde(default)]
    pub most_banned: Vec<BannedChampion>,
}

/// Une statistique qui change entre deux patchs. Les noms (`hp`, `armor`,
/// `FlatMagicDamageMod`…) sont ceux de Data Dragon.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StatChange {
    pub stat: String,
    pub before: f64,
    pub after: f64,
}

/// Statistiques de base modifiées d'un champion.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionChange {
    pub champion_id: u32,
    pub name: String,
    pub stats: Vec<StatChange>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ItemChangeKind {
    Added,
    Removed,
    Changed,
}

/// Objet ajouté, retiré ou modifié (Faille de l'invocateur seulement).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ItemChange {
    pub item_id: u32,
    pub name: String,
    pub kind: ItemChangeKind,
    /// Coût total avant / après ; `null` quand l'objet n'existe pas de ce côté.
    pub gold_before: Option<u32>,
    pub gold_after: Option<u32>,
    pub stats: Vec<StatChange>,
}

/// Ce qui a changé entre le patch courant et le précédent, calculé à partir
/// des fichiers Data Dragon (aucun texte de notes de patch).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PatchChanges {
    pub patch: String,
    /// `null` quand aucune version précédente n'est connue.
    pub previous_patch: Option<String>,
    #[serde(default)]
    pub champions: Vec<ChampionChange>,
    #[serde(default)]
    pub items: Vec<ItemChange>,
}

/// Rotation gratuite de la semaine (champion-v3 de Riot).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionRotation {
    /// Champions gratuits pour tous.
    #[serde(default)]
    pub free_champion_ids: Vec<u32>,
    /// Champions gratuits pour les nouveaux joueurs.
    #[serde(default)]
    pub free_champion_ids_for_new_players: Vec<u32>,
    /// Niveau d'invocateur jusqu'auquel un joueur est « nouveau ».
    #[serde(default)]
    pub max_new_player_level: u32,
}

/// Parties et victoires d'un champion d'un côté d'une âme.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct SoulGames {
    pub games: u32,
    pub wins: u32,
}

/// Une âme de dragon (`FIRE`, `WATER`, `EARTH`, `AIR`, `HEXTECH`, `CHEMTECH`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct SoulRecord {
    pub element: String,
    /// L'équipe du champion l'a prise ; `null` sous le minimum de parties.
    #[serde(default)]
    pub taken: Option<SoulGames>,
    /// L'équipe adverse l'a prise ; `null` sous le minimum de parties.
    #[serde(default)]
    pub conceded: Option<SoulGames>,
}

/// Victoires d'un champion selon les âmes de dragon
/// (`GET /v1/champion/{id}/souls`). Seules les parties dont l'âme est connue
/// comptent : celles collectées avant sa lecture n'y sont pas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionSouls {
    pub champion_id: u32,
    pub role: Role,
    /// Patch réellement utilisé.
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties du champion dont l'âme est connue ; 0 = données en cours.
    pub games: u32,
    /// Début de la plus ancienne (millisecondes).
    #[serde(default)]
    #[ts(type = "number | null")]
    pub since_ms: Option<i64>,
    /// Parties sans âme prise.
    pub no_soul: u32,
    /// Minimum de parties d'un côté d'une âme pour être montré.
    pub min_games: u32,
    #[serde(default)]
    pub souls: Vec<SoulRecord>,
}

/// `GET /v1/champion/{id}/averages` : ce que fait en moyenne un champion dans
/// un rôle et une tranche, pour comparer une partie à celles du même rang.
/// Parties classées solo avec chiffres de fin de partie, hors parties
/// annulées.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RankAverages {
    pub champion_id: u32,
    pub role: Role,
    /// Patch réellement utilisé.
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties comptées dans les moyennes.
    pub games: u32,
    /// Échantillon sous le minimum de parties du serveur : à signaler.
    #[serde(default)]
    pub low_data: bool,
    /// Durée moyenne d'une partie, en secondes.
    #[serde(default)]
    pub duration_s: f64,
    /// Par partie.
    #[serde(default)]
    pub kills: f64,
    #[serde(default)]
    pub deaths: f64,
    #[serde(default)]
    pub assists: f64,
    /// Par minute de jeu (total sur les parties / minutes totales).
    #[serde(default)]
    pub cs_per_min: f64,
    #[serde(default)]
    pub gold_per_min: f64,
    #[serde(default)]
    pub damage_per_min: f64,
    #[serde(default)]
    pub damage_taken_per_min: f64,
    #[serde(default)]
    pub vision_per_min: f64,
}

/// Dégâts moyens d'un champion aux champions, par partie et par type.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DamageMix {
    pub champion_id: u32,
    pub physical: u32,
    pub magic: u32,
    /// Dégâts bruts.
    pub raw: u32,
}

/// Réponse de `GET /v1/damage-mix`. Un champion trop peu joué n'y est pas.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DamageMixes {
    pub champions: Vec<DamageMix>,
}

/// Un champion proposé au bannissement.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BanSuggestion {
    pub champion_id: u32,
    /// Parties du champion sur les voies demandées.
    pub games: u32,
    /// Son taux de victoire sur ces parties (0 à 1).
    pub win_rate: f64,
    /// Taux de pick moyen sur ces voies (0 à 1).
    pub pick_rate: f64,
    /// `(win_rate - 0,5) * pick_rate` : négatif pour un champion qui perd plus qu'il ne gagne.
    pub gain: f64,
}

/// Réponse de `GET /v1/bans` : les meilleurs bans pour les voies du joueur.
/// L'application ne le demande plus ; gardé pour les versions 1.1 et antérieures.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BanSuggestions {
    pub patch: String,
    pub roles: Vec<Role>,
    /// Parties exigées pour qu'un champion soit proposé.
    pub min_games: u32,
    /// Triés par gain décroissant ; vide ou au moins deux, jamais un seul.
    pub entries: Vec<BanSuggestion>,
}
