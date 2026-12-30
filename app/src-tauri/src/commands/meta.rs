//! Commandes de la méta : accueil et tier list (serveur HPL, 0 appel Riot).

use crate::{send, CommandError, Core};
use hpl_lcu::counters::{advice, pickable_champions};
use hpl_lcu::{discover_credentials, Command, LcuClient};
use hpl_shared::{
    Ability, ChampionDetails, ChampionPlayers, ChampionRotation, ChampionSkin, ChampionSouls,
    ChampionStats, ChampionSummary, ChampionSynergies, ChampionTrend, ChosenLane, CounterAdvice,
    CurrentPick, DamageMixes, DeviceList, DeviceState, DuoResponse, HomeResponse, LadderResponse,
    LcuState, LiveBoardSeat, LiveDetails, LiveGame, MatchupsResponse, PatchChanges, ProBuilds,
    ProList, ProfileErrorKind, RankAverages, Role, SeasonImport, SeasonStats, StudioOverview,
    StudioResponse, TierListResponse,
};
use tauri::State;

/// Où en est ce PC avec le contrôle des appareils du serveur.
#[tauri::command]
pub async fn get_device_state(core: State<'_, Core>) -> Result<DeviceState, ProfileErrorKind> {
    core.meta.device().await
}

/// Les appareils connus ; refusé hors de l'appareil administrateur.
#[tauri::command]
pub async fn get_devices(core: State<'_, Core>) -> Result<DeviceList, ProfileErrorKind> {
    core.meta.devices().await
}

#[tauri::command]
pub async fn set_device_approval(
    core: State<'_, Core>,
    code: String,
    approve: bool,
) -> Result<DeviceList, ProfileErrorKind> {
    core.meta.set_device(&code, approve).await
}

/// Tout l'accueil en un appel. `tier` : tranche (`GOLD`, `ALL`…), `max` :
/// palier maximum inclus ; absents = valeurs par défaut du serveur.
#[tauri::command]
pub async fn get_home(
    core: State<'_, Core>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<HomeResponse, ProfileErrorKind> {
    core.meta.home(tier.as_deref(), max.as_deref()).await
}

/// Une mesure du Data Studio, par champion ou par rang ; `NotFound` sur un
/// serveur antérieur.
#[tauri::command]
pub async fn get_studio(
    core: State<'_, Core>,
    metric: String,
    by: String,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
    patch: Option<String>,
) -> Result<StudioResponse, ProfileErrorKind> {
    core.meta
        .studio(
            &metric,
            &by,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
            patch.as_deref(),
        )
        .await
}

/// Les pages d'ensemble du Data Studio ; `NotFound` sur un serveur antérieur.
#[tauri::command]
pub async fn get_studio_overview(
    core: State<'_, Core>,
    patch: Option<String>,
) -> Result<StudioOverview, ProfileErrorKind> {
    core.meta.studio_overview(patch.as_deref()).await
}

/// Les joueurs d'apex d'un champion, par rang officiel ; `NotFound` sur un
/// serveur antérieur.
#[tauri::command]
pub async fn get_champion_players(
    core: State<'_, Core>,
    champion_id: u32,
    limit: Option<u32>,
) -> Result<ChampionPlayers, ProfileErrorKind> {
    core.meta.champion_players(champion_id, limit).await
}

/// Les joueurs d'apex qui jouent surtout un champion.
#[tauri::command]
pub async fn get_otps(
    core: State<'_, Core>,
    limit: Option<u32>,
) -> Result<ChampionPlayers, ProfileErrorKind> {
    core.meta.otps(limit).await
}

/// Tier list filtrée ; chaque filtre est facultatif.
#[tauri::command]
pub async fn get_tierlist(
    core: State<'_, Core>,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
    patch: Option<String>,
    off_meta: Option<bool>,
    days: Option<u32>,
) -> Result<TierListResponse, ProfileErrorKind> {
    core.meta
        .tierlist(
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
            patch.as_deref(),
            off_meta.unwrap_or(false),
            days,
        )
        .await
}

/// Classement Challenger / Grand Maître / Maître d'une file (`solo` ou
/// `flex`) ; chaque filtre est facultatif (région : `euw` ou `kr`, sinon celle des réglages).
#[tauri::command]
pub async fn get_leaderboard(
    core: State<'_, Core>,
    queue: Option<String>,
    role: Option<String>,
    region: Option<String>,
    pro: Option<bool>,
) -> Result<LadderResponse, ProfileErrorKind> {
    core.meta
        .leaderboard(
            queue.as_deref(),
            role.as_deref(),
            region.as_deref(),
            pro.unwrap_or(false),
        )
        .await
}

/// Dégâts moyens de chaque champion, par type.
#[tauri::command]
pub async fn get_damage_mix(core: State<'_, Core>) -> Result<DamageMixes, ProfileErrorKind> {
    core.meta.damage_mix().await
}

/// Rotation gratuite de la semaine (le serveur appelle Riot au plus une fois par jour).
#[tauri::command]
pub async fn get_rotation(core: State<'_, Core>) -> Result<ChampionRotation, ProfileErrorKind> {
    core.meta.rotation().await
}

/// Ce qui a changé entre le patch courant et le précédent (Data Dragon).
#[tauri::command]
pub async fn get_patch_changes(core: State<'_, Core>) -> Result<PatchChanges, ProfileErrorKind> {
    core.meta.patch_changes().await
}

/// Partie en cours d'un joueur ; `NotFound` s'il n'est pas en partie. Les voies
/// devinées par le serveur cèdent la place aux vraies dans la partie de ce PC.
#[tauri::command]
pub async fn get_live_game(
    core: State<'_, Core>,
    puuid: String,
) -> Result<LiveGame, ProfileErrorKind> {
    let (game, running) = tokio::join!(core.meta.live_game(&puuid), running_game(&core));
    let mut game = game?;
    let lanes = core.state.borrow().lanes.clone();
    let seats = running.map(|g| g.seats).unwrap_or_default();
    let data = core.static_data.borrow().clone();
    hpl_lcu::lanes::settle(&mut game, &lanes, &seats, &data);
    Ok(game)
}

/// La partie jouée sur ce PC. Rien n'est demandé au jeu quand le client dit
/// qu'aucune partie ne tourne ; client fermé, on demande.
async fn running_game(core: &Core) -> Option<hpl_lcu::LiveGame> {
    let asks = {
        let state = core.state.borrow();
        state.lcu == LcuState::Disconnected || CurrentPick::playing(&state.phase)
    };
    match &core.running {
        Some(client) if asks => client.read().await,
        _ => None,
    }
}

/// Le tableau des scores de la partie jouée sur ce PC ; vide sans partie.
#[tauri::command]
pub async fn get_live_board(core: State<'_, Core>) -> Result<Vec<LiveBoardSeat>, ProfileErrorKind> {
    let asks = {
        let state = core.state.borrow();
        state.lcu == LcuState::Disconnected || CurrentPick::playing(&state.phase)
    };
    let Some(client) = core.running.as_ref().filter(|_| asks) else {
        return Ok(Vec::new());
    };
    let rows = client.board().await;
    let data = core.static_data.borrow().clone();
    Ok(rows
        .into_iter()
        .filter_map(|r| {
            Some(LiveBoardSeat {
                champion_id: data.champion_id_by_key(&r.champion_key)?,
                team_id: r.team_id,
                level: r.level,
                kills: r.kills,
                deaths: r.deaths,
                assists: r.assists,
                cs: r.cs,
                items: r.items,
            })
        })
        .collect())
}

/// Ma voie dans la partie en cours, corrigée à la main.
#[tauri::command]
pub async fn set_live_role(
    core: State<'_, Core>,
    game_id: u64,
    team_id: u32,
    champion_id: u32,
    role: Role,
) -> Result<(), CommandError> {
    let lane = ChosenLane {
        game_id,
        team_id,
        champion_id,
        role,
    };
    send(&core, Command::SetLane(lane)).await?;
    // Relue juste après, la partie doit déjà en tenir compte.
    let mut state = core.state.clone();
    let kept = state.wait_for(|s| s.lanes.chosen == Some(lane));
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), kept).await;
    Ok(())
}

/// Partie en cours d'un ami suivi (cache serveur de 2 min) ; `NotFound` s'il
/// n'est pas en partie.
#[tauri::command]
pub async fn get_friend_game(
    core: State<'_, Core>,
    puuid: String,
) -> Result<LiveGame, ProfileErrorKind> {
    core.meta.friend_live_game(&puuid).await
}

/// Rang et maîtrise des dix joueurs de la partie (peut être partiel : `partial`).
#[tauri::command]
pub async fn get_live_players(
    core: State<'_, Core>,
    puuid: String,
) -> Result<LiveDetails, ProfileErrorKind> {
    core.meta.live_players(&puuid).await
}

/// Stats d'un champion (rôle, tranche et palier max facultatifs) ; `NotFound`
/// quand le serveur n'a aucune donnée.
#[tauri::command]
pub async fn get_champion_stats(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
    vs: Option<u32>,
) -> Result<ChampionStats, ProfileErrorKind> {
    core.meta
        .champion_stats(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
            vs,
        )
        .await
}

/// Mon champion et ma voie, pendant la partie seulement : de quoi montrer ses
/// builds tant que le serveur ne voit pas la partie. D'après la sélection, sinon
/// le build importé, sinon le jeu lui-même.
#[tauri::command]
pub async fn get_current_pick(core: State<'_, Core>) -> Result<Option<CurrentPick>, CommandError> {
    let (phase, held) = {
        let state = core.state.borrow();
        let drafted = state.lanes.draft.iter().find(|s| s.me);
        let held = drafted
            .and_then(|s| Some((s.champion_id, s.role?)))
            .or_else(|| {
                let imported = state.imported_build.as_ref();
                imported.map(|s| (s.champion_id, s.role))
            });
        (state.phase.clone(), held)
    };
    if held.is_some() {
        return Ok(CurrentPick::of(&phase, held));
    }
    let Some(game) = running_game(&core).await else {
        return Ok(None);
    };
    let data = core.static_data.borrow().clone();
    let champion = data.champion_id_by_key(&game.me.champion_key);
    let role = Role::from_team_position(&game.me.position);
    Ok(champion
        .zip(role)
        .map(|(champion_id, role)| CurrentPick { champion_id, role }))
}

/// Courbe d'un champion patch par patch ; `NotFound` s'il est inconnu.
#[tauri::command]
pub async fn get_champion_patches(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<ChampionTrend, ProfileErrorKind> {
    core.meta
        .champion_patches(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
        )
        .await
}

/// Duels de voie d'un champion ; `NotFound` s'il n'y a aucune donnée.
#[tauri::command]
pub async fn get_champion_matchups(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
    widen: Option<bool>,
) -> Result<MatchupsResponse, ProfileErrorKind> {
    core.meta
        .champion_matchups(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
            widen.unwrap_or(false),
        )
        .await
}

/// Contres à montrer pendant la sélection contre `opponent_id` sur la voie
/// `role`. `recent` : champions des parties récentes (profil). Ne choisit et
/// n'importe rien.
#[tauri::command]
pub async fn get_counters(
    core: State<'_, Core>,
    opponent_id: u32,
    role: String,
    tier: Option<String>,
    max: Option<String>,
    recent: Vec<ChampionSummary>,
) -> Result<CounterAdvice, ProfileErrorKind> {
    let response = core
        .meta
        .champion_counters(opponent_id, &role, tier.as_deref(), max.as_deref())
        .await?;
    let pickable = match discover_credentials().await {
        Some(creds) => pickable_champions(&LcuClient::new(&creds)).await,
        None => None,
    };
    let draft = core.state.borrow().draft.clone();
    Ok(advice(
        &response,
        draft.as_ref(),
        pickable.as_deref(),
        &recent,
    ))
}

/// Moyennes d'un champion dans un rôle et une tranche ; `NotFound` s'il n'y a
/// aucune partie exploitable.
#[tauri::command]
pub async fn get_champion_averages(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<RankAverages, ProfileErrorKind> {
    core.meta
        .champion_averages(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
        )
        .await
}

/// Demande l'import de la saison d'un joueur (comptes liés, amis).
#[tauri::command]
pub async fn request_season_import(
    core: State<'_, Core>,
    puuid: String,
) -> Result<SeasonImport, ProfileErrorKind> {
    core.meta.request_season_import(&puuid).await
}

/// Ne plus suivre la saison de ce joueur (libère sa place sur le serveur).
#[tauri::command]
pub async fn cancel_season_import(
    core: State<'_, Core>,
    puuid: String,
) -> Result<SeasonImport, ProfileErrorKind> {
    core.meta.cancel_season_import(&puuid).await
}

/// Bilan de saison (champions, rôles, V/D, KDA) et progression de l'import.
#[tauri::command]
pub async fn get_season_stats(
    core: State<'_, Core>,
    puuid: String,
    queue: Option<u32>,
) -> Result<SeasonStats, ProfileErrorKind> {
    core.meta.season_stats(&puuid, queue).await
}

/// Tableaux de build d'un champion ; `NotFound` sans partie collectée.
#[tauri::command]
pub async fn get_champion_details(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<ChampionDetails, ProfileErrorKind> {
    core.meta
        .champion_details(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
        )
        .await
}

/// Victoires d'un champion selon les âmes de dragon.
#[tauri::command]
pub async fn get_champion_souls(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<ChampionSouls, ProfileErrorKind> {
    core.meta
        .champion_souls(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
        )
        .await
}

/// Meilleurs alliés d'un champion.
#[tauri::command]
pub async fn get_champion_synergies(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<ChampionSynergies, ProfileErrorKind> {
    core.meta
        .champion_synergies(
            champion_id,
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
        )
        .await
}

/// Paires de champions sur deux rôles alliés.
#[tauri::command]
pub async fn get_duo(
    core: State<'_, Core>,
    first: String,
    second: String,
    tier: Option<String>,
    max: Option<String>,
    patch: Option<String>,
) -> Result<DuoResponse, ProfileErrorKind> {
    core.meta
        .duo(
            &first,
            &second,
            tier.as_deref(),
            max.as_deref(),
            patch.as_deref(),
        )
        .await
}

/// Synergie de paires précises de deux voies alliées (écran de sélection).
#[tauri::command]
pub async fn get_duo_pairs(
    core: State<'_, Core>,
    first: String,
    second: String,
    pairs: Vec<(u32, u32)>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<DuoResponse, ProfileErrorKind> {
    core.meta
        .duo_pairs(&first, &second, &pairs, tier.as_deref(), max.as_deref())
        .await
}

/// Passif et sorts d'un champion (Data Dragon) ; vide tant qu'il n'est pas chargé.
#[tauri::command]
pub async fn get_champion_kit(
    core: State<'_, Core>,
    champion_id: u32,
) -> Result<Vec<Ability>, ProfileErrorKind> {
    let data = core.static_data.borrow().clone();
    data.champion_kit(None, champion_id).await.map_err(|e| {
        tracing::debug!("champion kit failed: {e}");
        ProfileErrorKind::Unreachable
    })
}

/// Skins d'un champion (Data Dragon), hors apparence de base et chromas.
#[tauri::command]
pub async fn get_champion_skins(
    core: State<'_, Core>,
    champion_id: u32,
) -> Result<Vec<ChampionSkin>, ProfileErrorKind> {
    let data = core.static_data.borrow().clone();
    data.champion_skins(None, champion_id).await.map_err(|e| {
        tracing::debug!("champion skins failed: {e}");
        ProfileErrorKind::Unreachable
    })
}

/// Les pros suivis par le serveur ; la source à citer vient avec.
#[tauri::command]
pub async fn get_pros(core: State<'_, Core>) -> Result<ProList, ProfileErrorKind> {
    core.meta.pros().await
}

/// Les parties des pros sur un champion, les deux régions sauf `from`.
#[tauri::command]
pub async fn get_pro_builds(
    core: State<'_, Core>,
    champion_id: u32,
    role: Option<String>,
    from: Option<String>,
) -> Result<ProBuilds, ProfileErrorKind> {
    core.meta
        .pro_builds(champion_id, role.as_deref(), from.as_deref())
        .await
}
