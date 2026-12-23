//! Commandes du profil joueur : Riot ID, catalogue, profil, historique, LP.

use crate::{settings, Core};
use hpl_lcu::{discover_credentials, fetch_current_account, resolve_my_riot_id, LcuClient};
use hpl_shared::{
    Catalog, ChampionMastery, EarlyDeaths, HistoryPage, LinkedAccount, LpHistory, MatchRanks,
    MatchTimeline, MetPlayers, MyRiotId, PlayerProfile, ProfileErrorKind, RiotId,
    HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX,
};
use tauri::State;

/// Millisecondes depuis l'époque Unix.
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Riot ID du joueur : celui du client League s'il est ouvert (ce compte est
/// alors lié automatiquement s'il est inconnu), sinon le compte actif, sinon
/// le réglage « Mon Riot ID ». `None` si aucun n'est connu.
#[tauri::command]
pub async fn get_my_riot_id(core: State<'_, Core>) -> Result<Option<MyRiotId>, ()> {
    let from_client = match discover_credentials().await {
        Some(creds) => fetch_current_account(&LcuClient::new(&creds), now_ms()).await,
        None => None,
    };
    if let Some(account) = &from_client {
        link_client_account(&core, account.clone());
    }
    let setting = {
        let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
        s.active_account_entry()
            .map(|a| a.riot_id.to_string())
            .unwrap_or_else(|| s.my_riot_id.clone())
    };
    Ok(resolve_my_riot_id(from_client.map(|a| a.riot_id), &setting))
}

/// Lie le compte du client ouvert s'il est inconnu (ou rafraîchit son icône
/// et son niveau) ; enregistre sur disque seulement si quelque chose change.
fn link_client_account(core: &Core, account: LinkedAccount) {
    let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
    let mut next = current.clone();
    next.link_account(account);
    // `last_used_ms` change à chaque appel : seul un changement visible compte.
    let same = |s: &hpl_shared::Settings| {
        s.accounts
            .iter()
            .map(|a| {
                (
                    a.riot_id.clone(),
                    a.puuid.clone(),
                    a.profile_icon_id,
                    a.summoner_level,
                )
            })
            .collect::<Vec<_>>()
    };
    if same(&next) == same(&current) && next.active_account == current.active_account {
        return;
    }
    if let Err(e) = settings::save(&core.config_dir, &next) {
        tracing::warn!("compte lié non enregistré : {e}");
        return;
    }
    *current = next;
}

/// Noms et images de tout le jeu (vide tant que Data Dragon n'est pas chargé).
#[tauri::command]
pub fn get_catalog(core: State<'_, Core>) -> Catalog {
    core.static_data.borrow().catalog()
}

#[tauri::command]
pub async fn get_profile(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<PlayerProfile, ProfileErrorKind> {
    let id =
        RiotId::parse(&format!("{game_name}#{tag_line}")).ok_or(ProfileErrorKind::InvalidRiotId)?;
    core.profiles.profile(&id).await
}

#[tauri::command]
pub async fn refresh_profile(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<PlayerProfile, ProfileErrorKind> {
    let id =
        RiotId::parse(&format!("{game_name}#{tag_line}")).ok_or(ProfileErrorKind::InvalidRiotId)?;
    core.profiles.refresh_profile(&id).await
}

/// Maîtrise d'un joueur consulté ; erreur sur un serveur antérieur.
#[tauri::command]
pub async fn get_player_mastery(
    core: State<'_, Core>,
    puuid: String,
) -> Result<Vec<ChampionMastery>, ProfileErrorKind> {
    core.profiles.mastery(&puuid).await
}

#[tauri::command]
pub async fn get_history(
    core: State<'_, Core>,
    puuid: String,
    start: u32,
    count: Option<u32>,
    queue: Option<u32>,
    expect_game: Option<u64>,
) -> Result<HistoryPage, ProfileErrorKind> {
    let count = count
        .unwrap_or(HISTORY_PAGE_DEFAULT)
        .clamp(1, HISTORY_PAGE_MAX);
    core.profiles
        .history_expecting(&puuid, start, count, queue, expect_game)
        .await
}

#[tauri::command]
pub async fn get_lp(core: State<'_, Core>, puuid: String) -> Result<LpHistory, ProfileErrorKind> {
    core.profiles.lp(&puuid).await
}

/// Qui a tué qui et les achats d'une partie terminée ; `NotFound` quand elle
/// est indisponible. À demander à l'ouverture de l'onglet qui les montre.
#[tauri::command]
pub async fn get_match_timeline(
    core: State<'_, Core>,
    match_id: String,
) -> Result<MatchTimeline, ProfileErrorKind> {
    core.profiles.match_timeline(&match_id).await
}

/// Ceux de ces joueurs déjà présents dans les parties stockées de `puuid` ;
/// `NotFound` sur un serveur antérieur.
#[tauri::command]
pub async fn get_met_players(
    core: State<'_, Core>,
    puuid: String,
    others: Vec<String>,
) -> Result<MetPlayers, ProfileErrorKind> {
    core.profiles.met(&puuid, &others).await
}

/// Morts avant dix minutes sur ces parties ; `NotFound` sur un serveur antérieur.
#[tauri::command]
pub async fn get_early_deaths(
    core: State<'_, Core>,
    puuid: String,
    matches: Vec<String>,
) -> Result<EarlyDeaths, ProfileErrorKind> {
    core.profiles.early_deaths(&puuid, &matches).await
}

/// Rang actuel des joueurs de cette partie (peut être partiel : `partial`).
#[tauri::command]
pub async fn get_match_ranks(
    core: State<'_, Core>,
    match_id: String,
) -> Result<MatchRanks, ProfileErrorKind> {
    core.profiles.match_ranks(&match_id).await
}
