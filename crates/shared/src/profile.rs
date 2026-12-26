//! Profil, historique et courbe de LP d'un joueur (phase 2).
//!
//! Servis par `GET /v1/profile/{nom}/{tag}`, `GET /v1/history/{puuid}` et
//! `GET /v1/lp/{puuid}` du serveur HPL, relayés tels quels à l'UI.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

use crate::Role;

/// Nombre maximal de parties par page d'historique.
pub const HISTORY_PAGE_MAX: u32 = 20;
/// Parties par page d'historique par défaut (et utilisées par le profil) :
/// chaque partie non connue coûte un appel Riot.
pub const HISTORY_PAGE_DEFAULT: u32 = 10;

/// File classée d'une entrée de rang.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum RankedQueue {
    /// Solo/duo (`RANKED_SOLO_5x5`).
    Solo,
    /// Flexible (`RANKED_FLEX_SR`).
    Flex,
}

impl RankedQueue {
    /// `queueType` de league-v4.
    pub fn from_riot(s: &str) -> Option<RankedQueue> {
        match s {
            "RANKED_SOLO_5x5" => Some(RankedQueue::Solo),
            "RANKED_FLEX_SR" => Some(RankedQueue::Flex),
            _ => None,
        }
    }
}

/// Rang dans une file : palier Riot (`"GOLD"`), division (`"II"`), LP, bilan.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RankedEntry {
    pub queue: RankedQueue,
    pub tier: String,
    pub division: String,
    pub lp: u32,
    pub wins: u32,
    pub losses: u32,
}

/// Bilan d'un champion sur les parties récentes.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionSummary {
    pub champion_id: u32,
    /// Identifiant Data Dragon (`MonkeyKing`), pour les images.
    pub champion_name: String,
    pub games: u32,
    pub wins: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
}

/// Forme récente : parties prises en compte (hors parties annulées) et victoires.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RecentForm {
    pub games: u32,
    pub wins: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PlayerProfile {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub summoner_level: u32,
    pub profile_icon_id: u32,
    pub solo: Option<RankedEntry>,
    pub flex: Option<RankedEntry>,
    /// Champions des parties récentes, du plus joué au moins joué (5 max).
    pub top_champions: Vec<ChampionSummary>,
    pub recent: RecentForm,
    /// Heure à laquelle le serveur a lu Riot (ms) ; 0 : serveur plus ancien.
    #[serde(default)]
    #[ts(type = "number")]
    pub fetched_at_ms: i64,
}

/// Chiffres d'un joueur que seuls les corps de partie récents portent.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ParticipantExtras {
    /// Lancers de Q, W, E et R.
    #[serde(default)]
    pub spell_casts: Vec<u32>,
    /// Lancers des deux sorts d'invocateur.
    #[serde(default)]
    pub summoner_casts: Vec<u32>,
    /// Pings : attaque, aide, ennemi disparu, en route, vision, repli, danger, poussée.
    #[serde(default)]
    pub pings: Vec<u32>,
    #[serde(default)]
    pub largest_killing_spree: u32,
    #[serde(default)]
    pub killing_sprees: u32,
    #[serde(default)]
    pub largest_critical: u32,
    #[serde(default)]
    pub physical_damage: u32,
    #[serde(default)]
    pub magic_damage: u32,
    #[serde(default)]
    pub true_damage: u32,
    /// Secondes de contrôle infligées.
    #[serde(default)]
    pub cc_time_s: u32,
    #[serde(default)]
    pub time_dead_s: u32,
    #[serde(default)]
    pub longest_alive_s: u32,
    #[serde(default)]
    pub gold_spent: u32,
    #[serde(default)]
    pub items_purchased: u32,
    #[serde(default)]
    pub consumables_purchased: u32,
    /// Monstres de la jungle tués.
    #[serde(default)]
    pub jungle_cs: u32,
}

/// Un des dix joueurs d'une partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchParticipant {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub champion_id: u32,
    pub champion_name: String,
    pub champion_level: u32,
    /// 100 (bleu) ou 200 (rouge).
    pub team_id: u32,
    pub role: Option<Role>,
    pub win: bool,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    /// Sbires + monstres neutres.
    pub cs: u32,
    pub gold: u32,
    /// Dégâts infligés aux champions.
    pub damage: u32,
    /// Emplacements 0 à 6 (0 = vide, 6 = balise).
    pub items: Vec<u32>,
    pub spells: [u32; 2],
    /// Rune clé de voûte (0 si inconnue).
    pub keystone: u32,
    /// Style de runes secondaire (0 si inconnu).
    pub secondary_style: u32,
    // Champs ajoutés après la première version : absents des anciens corps
    // stockés et des serveurs plus anciens que l'appli, d'où `default`.
    /// Score de vision.
    #[serde(default)]
    pub vision_score: u32,
    /// Balises de vision posées.
    #[serde(default)]
    pub wards_placed: u32,
    /// Balises adverses détruites.
    #[serde(default)]
    pub wards_killed: u32,
    /// Balises de contrôle posées.
    #[serde(default)]
    pub control_wards_placed: u32,
    /// Dégâts subis.
    #[serde(default)]
    pub damage_taken: u32,
    /// Dégâts auto-atténués (boucliers, résistances).
    #[serde(default)]
    pub damage_mitigated: u32,
    /// Soins totaux.
    #[serde(default)]
    pub healing: u32,
    /// Soins et boucliers prodigués aux alliés.
    #[serde(default)]
    pub heals_on_allies: u32,
    /// Dégâts infligés aux objectifs.
    #[serde(default)]
    pub objective_damage: u32,
    /// Dégâts infligés aux tourelles.
    #[serde(default)]
    pub turret_damage: u32,
    /// Tourelles détruites (coup fatal).
    #[serde(default)]
    pub turrets_destroyed: u32,
    /// Inhibiteurs détruits (coup fatal).
    #[serde(default)]
    pub inhibitors_destroyed: u32,
    /// Dragons tués.
    #[serde(default)]
    pub dragons: u32,
    /// Nashors tués.
    #[serde(default)]
    pub barons: u32,
    /// Doubles éliminations.
    #[serde(default)]
    pub double_kills: u32,
    /// Triples éliminations.
    #[serde(default)]
    pub triple_kills: u32,
    /// Quadruples éliminations.
    #[serde(default)]
    pub quadra_kills: u32,
    /// Pentakills.
    #[serde(default)]
    pub penta_kills: u32,
    /// Plus grand nombre d'éliminations rapprochées (2 = doublé).
    #[serde(default)]
    pub largest_multi_kill: u32,
    /// Plus longue série d'éliminations sans mourir ; absente des parties
    /// gardées avant que le serveur la lise.
    #[serde(default)]
    pub largest_killing_spree: Option<u32>,
    /// A pris le premier sang.
    #[serde(default)]
    pub first_blood: bool,
    /// A assisté le premier sang.
    #[serde(default)]
    pub first_blood_assist: bool,
    /// A détruit la première tourelle.
    #[serde(default)]
    pub first_tower: bool,
    /// Style de runes principal (0 si inconnu).
    #[serde(default)]
    pub primary_style: u32,
    /// Les 6 runes de la page : 4 du style principal puis 2 du secondaire
    /// (vide si inconnues).
    #[serde(default)]
    pub perks: Vec<u32>,
    /// Les 3 fragments de la page : attaque, adaptation, défense (vide si inconnus).
    #[serde(default)]
    pub stat_shards: Vec<u32>,
    /// Lancers, pings et chiffres détaillés ; absents des parties mises en cache
    /// avant leur lecture et des anciens serveurs.
    #[serde(default)]
    pub extras: Option<ParticipantExtras>,
}

/// Une partie, avec ses dix joueurs.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchSummary {
    pub match_id: String,
    pub queue_id: u32,
    /// Début de la partie, en millisecondes depuis l'époque Unix.
    #[ts(type = "number")]
    pub game_creation: i64,
    pub duration_s: u32,
    /// Partie annulée (reddition anticipée) : ni victoire ni défaite.
    pub remake: bool,
    pub participants: Vec<MatchParticipant>,
    /// Bans et objectifs par équipe ; vide pour une partie stockée avant ce champ.
    #[serde(default)]
    pub teams: Vec<MatchTeam>,
}

/// Bans et objectifs pris par une équipe (`info.teams` de match-v5).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchTeam {
    /// 100 (bleu) ou 200 (rouge).
    pub team_id: u32,
    /// Champions bannis, dans l'ordre (les bans vides sont omis).
    pub bans: Vec<u32>,
    pub towers: u32,
    pub inhibitors: u32,
    pub dragons: u32,
    pub barons: u32,
    /// Hérauts de la Faille.
    pub heralds: u32,
    /// Larves du Néant.
    pub grubs: u32,
}

impl MatchSummary {
    pub fn participant(&self, puuid: &str) -> Option<&MatchParticipant> {
        self.participants.iter().find(|p| p.puuid == puuid)
    }
}

/// Axes d'une note de performance, de 0 à 100 (50 = la médiane du
/// poste, 100 = le double). `None` quand la partie ne contient pas la donnée
/// (anciens corps sans vision ni objectifs). Formule propre à HPL : voir
/// `hpl-server/src/player/score.rs`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PerformanceAxes {
    pub combat: Option<f32>,
    pub survival: Option<f32>,
    pub vision: Option<f32>,
    pub objectives: Option<f32>,
    pub farm: Option<f32>,
}

/// Note d'un joueur dans une partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PlayerScore {
    pub puuid: String,
    /// De 0 à 10, une décimale.
    pub score: f32,
    /// La même note sur 100 (`score` × 10, entier).
    pub points: u32,
    /// Rang dans la partie, de 1 (meilleure note) à 10 ; à égalité, la
    /// meilleure KDA puis la position dans la partie départagent.
    pub rank: u32,
    pub axes: PerformanceAxes,
    /// Meilleure note de son équipe.
    pub best_of_team: bool,
    /// MVP : meilleur de l'équipe gagnante ; As : meilleur de l'équipe perdante.
    pub badge: Option<ScoreBadge>,
}

/// Distinction d'une partie.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ScoreBadge {
    Mvp,
    Ace,
}

/// Les notes des dix joueurs d'une partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchScores {
    pub match_id: String,
    pub players: Vec<PlayerScore>,
}

/// Moyenne des notes d'un joueur sur une sélection de parties.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PerformanceAverage {
    pub games: u32,
    pub score: f32,
    pub axes: PerformanceAxes,
    /// Régularité de 0 à 100 (écart des notes d'une partie à l'autre) ; `None`
    /// sous 3 parties.
    pub consistency: Option<f32>,
}

/// Performance d'un joueur sur un champion.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionPerformance {
    pub champion_id: u32,
    pub champion_name: String,
    pub games: u32,
    pub wins: u32,
    pub losses: u32,
    /// (éliminations + assistances) / morts, sur l'ensemble des parties (morts ≥ 1).
    pub kda: f32,
    pub avg_kills: f32,
    pub avg_deaths: f32,
    pub avg_assists: f32,
    pub cs_per_min: f32,
}

/// Performance d'un joueur à un rôle.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RolePerformance {
    pub role: Role,
    pub games: u32,
    pub wins: u32,
    /// Part des parties jouées à ce rôle, de 0 à 1.
    pub share: f32,
    /// Champions joués à ce rôle, les plus joués d'abord ; vide sur un serveur plus ancien.
    #[serde(default)]
    pub champions: Vec<ChampionPerformance>,
}

/// Champions et rôles d'un joueur sur ses parties stockées.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PlayerPerformance {
    pub puuid: String,
    /// Parties comptées (annulées exclues).
    pub games: u32,
    /// File filtrée (`queue=` de match-v5), `None` = toutes.
    pub queue: Option<u32>,
    /// Les plus jouées d'abord.
    pub champions: Vec<ChampionPerformance>,
    /// Les plus jouées d'abord.
    pub roles: Vec<RolePerformance>,
    /// Vrai quand la recherche a atteint sa limite de parties stockées : des
    /// parties plus anciennes du joueur ont pu ne pas être vues.
    #[serde(default)]
    pub truncated: bool,
}

/// Une page d'historique (les plus récentes d'abord).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct HistoryPage {
    pub puuid: String,
    pub start: u32,
    pub matches: Vec<MatchSummary>,
    /// D'autres parties existent après cette page.
    pub has_more: bool,
    /// Notes des dix joueurs de chaque partie de la page (parties annulées
    /// exclues). Absent chez un serveur d'avant les notes.
    #[serde(default)]
    pub scores: Vec<MatchScores>,
    /// Moyenne du joueur sur les parties de cette page.
    #[serde(default)]
    pub average: Option<PerformanceAverage>,
}

/// Relevé de LP en solo/duo à un instant donné.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LpPoint {
    /// Millisecondes depuis l'époque Unix.
    #[ts(type = "number")]
    pub at: i64,
    pub tier: String,
    pub division: String,
    pub lp: u32,
    pub wins: u32,
    pub losses: u32,
}

/// Courbe de LP solo/duo, du plus ancien relevé au plus récent.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LpHistory {
    pub puuid: String,
    pub points: Vec<LpPoint>,
    /// Écart de LP des parties que deux relevés isolent, de la plus ancienne à
    /// la plus récente ; vide d'un ancien serveur.
    #[serde(default)]
    #[ts(as = "Option<Vec<LpGame>>", optional)]
    pub games: Vec<LpGame>,
}

/// LP gagnés ou perdus sur une partie classée solo/duo.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LpGame {
    pub match_id: String,
    pub delta: i32,
}

/// Un joueur déjà présent dans des parties stockées du joueur.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MetPlayer {
    pub puuid: String,
    /// Parties communes, et celles que le joueur a gagnées.
    pub games: u32,
    pub wins: u32,
    /// Parmi elles, dans la même équipe (le reste : en face).
    pub together: u32,
    pub together_wins: u32,
    /// Début de la plus récente, en ms depuis l'époque Unix.
    #[ts(type = "number")]
    pub last_at: i64,
}

/// `GET /v1/met/{puuid}?with=` : seuls les joueurs déjà croisés sont listés.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MetPlayers {
    pub players: Vec<MetPlayer>,
    /// Des parties stockées plus anciennes n'ont pas été regardées.
    pub truncated: bool,
}

/// Pourquoi le profil, l'historique ou la courbe n'a pas pu être chargé.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ProfileErrorKind {
    /// Serveur injoignable (adresse, réseau).
    Unreachable,
    /// Clé d'accès refusée.
    Unauthorized,
    /// Riot ID inconnu.
    NotFound,
    /// Riot ID mal écrit (attendu : Nom#TAG).
    InvalidRiotId,
    /// Quota Riot atteint : réessayer dans un instant.
    RateLimited,
    /// Le serveur n'a pas eu de réponse à temps (Riot lent ou file d'attente).
    Timeout,
    /// L'API Riot est en panne ou refuse la clé du serveur (502).
    RiotUnavailable,
    /// Serveur trop ancien (pas encore de profils) ou erreur serveur.
    Server,
    /// Actualisation demandée trop tôt après la précédente.
    TooSoon,
}

/// Riot ID découpé : `"Nom#TAG"` → (`"Nom"`, `"TAG"`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RiotId {
    pub game_name: String,
    pub tag_line: String,
}

impl RiotId {
    /// Lit `Nom#TAG` (espaces autour ignorés). Le nom fait 3 à 16 caractères,
    /// le tag 3 à 5 ; `None` sinon.
    pub fn parse(s: &str) -> Option<RiotId> {
        let (name, tag) = s.trim().rsplit_once('#')?;
        let (name, tag) = (name.trim(), tag.trim());
        let len = |x: &str| x.chars().count();
        if !(3..=16).contains(&len(name)) || !(3..=5).contains(&len(tag)) || tag.contains(' ') {
            return None;
        }
        Some(RiotId {
            game_name: name.to_string(),
            tag_line: tag.to_string(),
        })
    }
}

impl std::fmt::Display for RiotId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}#{}", self.game_name, self.tag_line)
    }
}

impl RiotId {
    /// Même Riot ID, sans tenir compte de la casse (Riot ne la distingue pas).
    pub fn same_as(&self, other: &RiotId) -> bool {
        self.game_name.to_lowercase() == other.game_name.to_lowercase()
            && self.tag_line.to_lowercase() == other.tag_line.to_lowercase()
    }
}

/// Comment un compte lié a été ajouté.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum AccountOrigin {
    /// Détecté sur le client League ouvert.
    Client,
    /// Saisi à la main (`Nom#TAG`), vérifié par le serveur ou migré des anciens réglages.
    Manual,
}

/// Un compte lié à l'appli (stocké localement dans les réglages).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LinkedAccount {
    pub riot_id: RiotId,
    /// Vide tant qu'inconnu (compte migré, pas encore vérifié).
    #[serde(default)]
    pub puuid: String,
    /// Vide si inconnue.
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub profile_icon_id: u32,
    #[serde(default)]
    pub summoner_level: u32,
    /// Dernier usage (ms depuis l'époque Unix).
    #[serde(default)]
    #[ts(type = "number")]
    pub last_used_ms: u64,
    pub origin: AccountOrigin,
}

/// Comptes liés et compte actif, tels que les commandes les rendent à l'UI.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct AccountsState {
    pub accounts: Vec<LinkedAccount>,
    pub active: Option<RiotId>,
}

/// Riot ID du joueur local et sa provenance.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum RiotIdSource {
    /// Client League ouvert.
    Client,
    /// Réglage « Mon Riot ID ».
    Settings,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MyRiotId {
    pub riot_id: RiotId,
    pub source: RiotIdSource,
}

/// Noms et images Data Dragon (fr_FR) de tout le jeu, pour le profil et
/// l'historique, qui montrent n'importe quel champion, objet ou rune.
/// Vide tant que Data Dragon n'est pas chargé (l'UI retombe sur des initiales).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Catalog {
    /// Version Data Dragon (`26.10.1`), vide si inconnue.
    pub version: String,
    /// Langue des noms : l'UI redemande tant qu'elle n'est pas la sienne.
    #[serde(default)]
    pub language: crate::Language,
    #[ts(type = "Record<number, string>")]
    pub champion_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub champion_images: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub item_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub item_icons: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub spell_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub spell_icons: HashMap<u32, String>,
    /// Runes et styles de runes.
    #[ts(type = "Record<number, string>")]
    pub rune_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub rune_icons: HashMap<u32, String>,
    /// Arbres de runes, dans l'ordre du jeu.
    #[serde(default)]
    pub rune_trees: Vec<RuneTree>,
    /// Prix total des objets, en or.
    #[serde(default)]
    #[ts(type = "Record<number, number>")]
    pub item_gold: HashMap<u32, u32>,
    /// Description des objets (statistiques et passifs), texte sans balises.
    #[serde(default)]
    #[ts(type = "Record<number, string>")]
    pub item_texts: HashMap<u32, String>,
    /// Composants directs des objets (recettes).
    #[serde(default)]
    #[ts(type = "Record<number, Array<number>>")]
    pub item_from: HashMap<u32, Vec<u32>>,
    /// Description courte des runes, texte sans balises.
    #[serde(default)]
    #[ts(type = "Record<number, string>")]
    pub rune_texts: HashMap<u32, String>,
    /// Statistiques de base des champions, telles que Data Dragon les publie.
    #[serde(default)]
    pub champion_stats: HashMap<u32, BaseStats>,
}

/// Statistiques de base d'un champion : niveau 1 et gain par niveau.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct BaseStats {
    pub hp: f64,
    pub hp_per_level: f64,
    pub mp: f64,
    pub mp_per_level: f64,
    pub armor: f64,
    pub armor_per_level: f64,
    pub magic_resist: f64,
    pub magic_resist_per_level: f64,
    pub attack_damage: f64,
    pub attack_damage_per_level: f64,
    pub attack_speed: f64,
    /// En pourcentage par niveau.
    pub attack_speed_per_level: f64,
    pub move_speed: f64,
    pub range: f64,
    /// Rôles Data Dragon, en anglais (`Mage`, `Assassin`).
    pub tags: Vec<String>,
    /// Ressource, dans la langue des données (`Mana`, `Énergie`).
    pub resource: String,
}

/// Valeurs lues dans du JSON : jamais de NaN.
impl Eq for BaseStats {}

/// Un arbre de runes : ses lignes, la première étant les runes clés.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RuneTree {
    pub id: u32,
    pub slots: Vec<Vec<u32>>,
}

/// Un skin d'un champion (Data Dragon), hors apparence de base et chromas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionSkin {
    /// Numéro dans le nom des images (`Ahri_14.jpg`).
    pub number: u32,
    pub name: String,
}

/// Une capacité d'un champion (Data Dragon).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Ability {
    /// `P`, `Q`, `W`, `E` ou `R`.
    pub key: String,
    pub name: String,
    pub description: String,
    pub image: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_participant_body_reads_with_defaults() {
        let old = r#"{"puuid":"p","gameName":"A","tagLine":"EUW","championId":1,
            "championName":"Annie","championLevel":10,"teamId":100,"role":"mid","win":true,
            "kills":1,"deaths":2,"assists":3,"cs":100,"gold":9000,"damage":15000,
            "items":[0,0,0,0,0,0,0],"spells":[4,14],"keystone":8112,"secondaryStyle":8200}"#;
        let p: MatchParticipant = serde_json::from_str(old).unwrap();
        assert_eq!((p.vision_score, p.damage_taken, p.penta_kills), (0, 0, 0));
        assert!(!p.first_blood);
        assert!(p.perks.is_empty() && p.stat_shards.is_empty());
    }

    #[test]
    fn riot_id_parses_name_and_tag() {
        let id = RiotId::parse("  Le Héros#EUW ").unwrap();
        assert_eq!(id.game_name, "Le Héros");
        assert_eq!(id.tag_line, "EUW");
        assert_eq!(id.to_string(), "Le Héros#EUW");
        // The last # separates the tag.
        assert_eq!(RiotId::parse("a#b#1234").unwrap().game_name, "a#b");
    }

    #[test]
    fn riot_id_rejects_malformed_input() {
        for s in [
            "",
            "Nom",
            "Nom#",
            "#EUW",
            "ab#EUW",
            "Nom#E",
            "Nom#TOOLONG",
            "Nom#E W",
            "x".repeat(17).as_str(),
        ] {
            assert_eq!(RiotId::parse(s), None, "{s}");
        }
    }

    #[test]
    fn ranked_queue_from_riot() {
        assert_eq!(
            RankedQueue::from_riot("RANKED_SOLO_5x5"),
            Some(RankedQueue::Solo)
        );
        assert_eq!(
            RankedQueue::from_riot("RANKED_FLEX_SR"),
            Some(RankedQueue::Flex)
        );
        assert_eq!(RankedQueue::from_riot("CHERRY"), None);
    }

    #[test]
    fn history_page_shape_is_camel_case() {
        let page = HistoryPage {
            puuid: "p".into(),
            start: 0,
            matches: vec![],
            has_more: true,
            scores: vec![],
            average: None,
        };
        let v = serde_json::to_value(&page).unwrap();
        assert_eq!(v["hasMore"], true);
        assert_eq!(
            serde_json::to_value(ProfileErrorKind::NotFound).unwrap(),
            "not_found"
        );
    }
}
