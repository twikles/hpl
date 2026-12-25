import type { ChampionPlayers } from "../generated/ChampionPlayers";
import type { ProBuilds } from "../generated/ProBuilds";
import type { BanSuggestions } from "../generated/BanSuggestions";
import type { Role } from "../generated/Role";
import type { ProList } from "../generated/ProList";
import type { Region } from "../generated/Region";
import type { StudioBy } from "../generated/StudioBy";
import type { StudioMetric } from "../generated/StudioMetric";
import type { StudioOverview } from "../generated/StudioOverview";
import type { StudioResponse } from "../generated/StudioResponse";
import type { ChampionSummary } from "../generated/ChampionSummary";
import type { CounterAdvice } from "../generated/CounterAdvice";
import { invoke } from "@tauri-apps/api/core";
import type { Ability } from "../generated/Ability";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionSouls } from "../generated/ChampionSouls";
import type { GameMode } from "../generated/GameMode";
import type { ModeChampionStats } from "../generated/ModeChampionStats";
import type { ModeTierList } from "../generated/ModeTierList";
import type { ChampionSynergies } from "../generated/ChampionSynergies";
import type { DuoResponse } from "../generated/DuoResponse";
import type { PatchChanges } from "../generated/PatchChanges";
import type { LadderResponse } from "../generated/LadderResponse";
import type { ChampionTrend } from "../generated/ChampionTrend";
import type { ChampionStats } from "../generated/ChampionStats";
import type { CurrentPick } from "../generated/CurrentPick";
import type { ChampionRotation } from "../generated/ChampionRotation";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { RankAverages } from "../generated/RankAverages";
import type { LiveDetails } from "../generated/LiveDetails";
import type { HomeResponse } from "../generated/HomeResponse";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveTags } from "../generated/LiveTags";
import type { LoadingScreen } from "../generated/LoadingScreen";
import type { TierListResponse } from "../generated/TierListResponse";
import type { SeasonImport } from "../generated/SeasonImport";
import type { SeasonStats } from "../generated/SeasonStats";

/** Méta du patch servie par le serveur HPL. */
export interface MetaBridge {
  /** Accueil en un appel (`GET /v1/home`) ; `null` = tranche automatique. Rejette si le serveur est injoignable. */
  /** Ce PC face au contrôle des appareils ; échoue sur un serveur antérieur. */
  getHome(tier: string | null, max: string | null): Promise<HomeResponse>;
  /** Tier list (`GET /v1/tierlist`) ; chaque filtre `null` = défaut du serveur. Rejette si le serveur est injoignable.
   * `days` (7, 14 ou 30) exclut `patch` ; la réponse porte alors `days` et `sinceMs`, le début réel des
   * parties comptées. Un serveur ancien ignore `days` et répond sans lui. */
  getTierlist(role: string | null, tier: string | null, max: string | null, patch: string | null, offMeta?: boolean, days?: number | null): Promise<TierListResponse>;
  /** Classement Challenger/Grandmaster/Maître (`GET /v1/leaderboard`) ; `queue` : `solo` ou `flex`. Rejette si le serveur est injoignable. */
  /** Tableaux de build (`GET /v1/champion/{id}/details`) ; rejette `not_found` sans données ou serveur trop ancien. */
  getChampionDetails(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionDetails>;
  /** Meilleurs alliés (`GET /v1/champion/{id}/synergies`). */
  /** Victoires selon les âmes de dragon (`GET /v1/champion/{id}/souls`) ; `games` à 0 = données en
   * cours ; rejette `not_found` sans données ou serveur trop ancien. */
  getChampionSouls(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionSouls>;
  /** Tier list ARAM ou Flex (`GET /v1/modes/{mode}/tierlist`) ; `role` ne compte qu'en Flex, `matches` à 0 =
   * collecte en cours. Échantillon : les parties des joueurs suivis par le serveur (la moitié Diamant
   * et plus), sans filtre de rang. « not_found » sur un serveur antérieur. */
  getModeTierList(mode: GameMode, role: string | null): Promise<ModeTierList>;
  /** Un champion en ARAM ou en Flex ; objets finaux sans ordre d'achat. « not_found » sur un serveur antérieur. */
  getModeChampion(mode: GameMode, championId: number, role: string | null): Promise<ModeChampionStats>;
  /** Joueurs d'apex d'un champion, par rang officiel ; « not_found » sur un serveur antérieur. */
  getChampionPlayers(championId: number, limit: number | null): Promise<ChampionPlayers>;
  /** Joueurs d'apex qui jouent surtout un champion. */
  getOtps(limit: number | null): Promise<ChampionPlayers>;
  /** Pros suivis par le serveur ; afficher `source` avec la liste. */
  getPros(): Promise<ProList>;
  /** Parties des pros sur un champion ; `from` nul = les deux régions. */
  getProBuilds(championId: number, role: string | null, from: Region | null): Promise<ProBuilds>;
  /** Bans proposés pour ces voies (toutes si vide) ; `not_found` sur un ancien serveur. */
  getBanSuggestions(roles: Role[], tier: string | null, max: string | null): Promise<BanSuggestions>;
  /** Pages d'ensemble du Data Studio ; « not_found » sur un serveur antérieur. */
  getStudioOverview(patch: string | null): Promise<StudioOverview>;
  /** Une mesure du Data Studio ; « not_found » sur un serveur antérieur. */
  getStudio(metric: StudioMetric, by: StudioBy, role: string | null, tier: string | null, max: string | null, patch?: string | null): Promise<StudioResponse>;
  getChampionSynergies(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionSynergies>;
  /** Paires de deux rôles alliés (`GET /v1/duo`). */
  getDuo(first: string, second: string, tier: string | null, max: string | null, patch: string | null): Promise<DuoResponse>;
  /** Paires précises `[champion de first, champion de second]`, 5 au plus. */
  getDuoPairs(first: string, second: string, pairs: [number, number][], tier: string | null, max: string | null): Promise<DuoResponse>;
  /** Passif et sorts (Data Dragon) ; liste vide tant qu'il n'est pas chargé. */
  getChampionKit(championId: number): Promise<Ability[]>;
  getLeaderboard(queue: string | null, role: string | null, region: string | null, pro?: boolean): Promise<LadderResponse>;
  /** Rotation gratuite de la semaine (`GET /v1/rotation`). Rejette avec un `ProfileErrorKind` (`not_found` : serveur trop ancien). */
  getRotation(): Promise<ChampionRotation>;
  /** Demande l'import de la saison d'un joueur (`POST /v1/season/{puuid}/import`). */
  requestSeasonImport(puuid: string): Promise<SeasonImport>;
  /** Ne plus suivre la saison de ce joueur (`DELETE /v1/season/{puuid}/import`). */
  cancelSeasonImport(puuid: string): Promise<SeasonImport>;
  /** Bilan de saison et progression (`GET /v1/season/{puuid}`) ; `queue` : file match-v5, `null` = toutes. */
  getSeasonStats(puuid: string, queue: number | null): Promise<SeasonStats>;
  /** Champions et objets modifiés entre le patch courant et le précédent (`GET /v1/patch-changes`). */
  getPatchChanges(): Promise<PatchChanges>;
  /** Partie en cours d'un joueur (`GET /v1/live`) ; rejette `not_found` s'il n'est pas en partie. */
  getLiveGame(puuid: string): Promise<LiveGame>;
  /** Rang et bilan des joueurs pendant le chargement ; rejette `not_found` hors partie. */
  getLoadingScreen(puuid: string): Promise<LoadingScreen>;
  /** Rang et maîtrise des dix joueurs de la partie en cours ; `partial` si des données manquent. */
  getLivePlayers(puuid: string): Promise<LiveDetails>;
  /** Étiquettes et forme récente des joueurs de la partie ; `partial` tant que des historiques se remplissent. */
  getLiveTags(puuid: string): Promise<LiveTags>;
  /** Stats d'un champion (`GET /v1/stats/{id}`) ; rejette `not_found` sans données.
   * `vs` : adversaire de voie ; la réponse porte `versus` si le serveur a assez de duels. */
  getChampionStats(championId: number, role: string | null, tier: string | null, max: string | null, vs?: number | null): Promise<ChampionStats>;
  /** Champion importé pour la partie en cours ; `null` hors partie. */
  getCurrentPick(): Promise<CurrentPick | null>;
  /** Courbe du champion patch par patch (`GET /v1/champion/{id}/patches`) ; rejette `not_found` si inconnu. */
  getChampionPatches(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionTrend>;
  /** Duels de voie du champion (`GET /v1/champion/{id}/matchups`) ; rejette `not_found` sans données.
   * `widen` : les duels trop courts sont élargis et portent leur étape. */
  getChampionMatchups(championId: number, role: string | null, tier: string | null, max: string | null, widen?: boolean): Promise<MatchupsResponse>;
  /** Contres à montrer pendant la sélection contre `opponentId` ; `recent` : champions des parties récentes. Ne choisit et n'importe rien. */
  getCounters(opponentId: number, role: string, tier: string | null, max: string | null, recent: ChampionSummary[]): Promise<CounterAdvice>;
  /** Moyennes du champion (`GET /v1/champion/{id}/averages`) ; `role` `null` = le plus joué. `lowData` sur petit échantillon. Rejette `not_found` sans données, `server` si le serveur est trop ancien pour cette route. */
  getChampionAverages(championId: number, role: string | null, tier: string | null, max: string | null): Promise<RankAverages>;
}

export const metaBridge: MetaBridge = {
  getHome: (tier, max) => invoke<HomeResponse>("get_home", { tier, max }),
  getTierlist: (role, tier, max, patch, offMeta = false, days = null) => invoke<TierListResponse>("get_tierlist", { role, tier, max, patch, offMeta, days }),
  getChampionDetails: (championId, role, tier, max) => invoke<ChampionDetails>("get_champion_details", { championId, role, tier, max }),
  getChampionSouls: (championId, role, tier, max) => invoke<ChampionSouls>("get_champion_souls", { championId, role, tier, max }),
  getChampionPlayers: (championId, limit) => invoke<ChampionPlayers>("get_champion_players", { championId, limit }),
  getModeTierList: (mode, role) => invoke<ModeTierList>("get_mode_tier_list", { mode, role }),
  getModeChampion: (mode, championId, role) => invoke<ModeChampionStats>("get_mode_champion", { mode, championId, role }),
  getOtps: (limit) => invoke<ChampionPlayers>("get_otps", { limit }),
  getPros: () => invoke<ProList>("get_pros"),
  getProBuilds: (championId, role, from) => invoke<ProBuilds>("get_pro_builds", { championId, role, from }),
  getBanSuggestions: (roles, tier, max) => invoke<BanSuggestions>("get_ban_suggestions", { roles, tier, max }),
  getStudioOverview: (patch) => invoke<StudioOverview>("get_studio_overview", { patch }),
  getStudio: (metric, by, role, tier, max, patch = null) => invoke<StudioResponse>("get_studio", { metric, by, role, tier, max, patch }),
  getChampionSynergies: (championId, role, tier, max) => invoke<ChampionSynergies>("get_champion_synergies", { championId, role, tier, max }),
  getDuo: (first, second, tier, max, patch) => invoke<DuoResponse>("get_duo", { first, second, tier, max, patch }),
  getDuoPairs: (first, second, pairs, tier, max) => invoke<DuoResponse>("get_duo_pairs", { first, second, pairs, tier, max }),
  getChampionKit: (championId) => invoke<Ability[]>("get_champion_kit", { championId }),
  getLeaderboard: (queue, role, region, pro = false) => invoke<LadderResponse>("get_leaderboard", { queue, role, region, pro }),
  getRotation: () => invoke<ChampionRotation>("get_rotation"),
  requestSeasonImport: (puuid) => invoke<SeasonImport>("request_season_import", { puuid }),
  cancelSeasonImport: (puuid) => invoke<SeasonImport>("cancel_season_import", { puuid }),
  getSeasonStats: (puuid, queue) => invoke<SeasonStats>("get_season_stats", { puuid, queue }),
  getPatchChanges: () => invoke<PatchChanges>("get_patch_changes"),
  getLiveGame: (puuid) => invoke<LiveGame>("get_live_game", { puuid }),
  getLoadingScreen: (puuid) => invoke<LoadingScreen>("get_loading_screen", { puuid }),
  getLivePlayers: (puuid) => invoke<LiveDetails>("get_live_players", { puuid }),
  getLiveTags: (puuid) => invoke<LiveTags>("get_live_tags", { puuid }),
  getChampionStats: (championId, role, tier, max, vs) =>
    invoke<ChampionStats>("get_champion_stats", { championId, role, tier, max, vs }),
  getCurrentPick: () => invoke<CurrentPick | null>("get_current_pick"),
  getChampionPatches: (championId, role, tier, max) =>
    invoke<ChampionTrend>("get_champion_patches", { championId, role, tier, max }),
  getChampionMatchups: (championId, role, tier, max, widen) =>
    invoke<MatchupsResponse>("get_champion_matchups", { championId, role, tier, max, widen }),
  getCounters: (opponentId, role, tier, max, recent) => invoke<CounterAdvice>("get_counters", { opponentId, role, tier, max, recent }),
  getChampionAverages: (championId, role, tier, max) =>
    invoke<RankAverages>("get_champion_averages", { championId, role, tier, max }),
};
