import { invoke } from "@tauri-apps/api/core";
import type { ChampionStats } from "../generated/ChampionStats";
import type { ChampionTrend } from "../generated/ChampionTrend";
import type { HomeResponse } from "../generated/HomeResponse";
import type { LadderResponse } from "../generated/LadderResponse";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { TierListResponse } from "../generated/TierListResponse";

/** Méta du patch servie par le serveur HPL. */
export interface MetaBridge {
  /** Accueil en un appel (`GET /v1/home`) ; `null` = tranche automatique. Rejette si le serveur est injoignable. */
  getHome(tier: string | null, max: string | null): Promise<HomeResponse>;
  /** Tier list (`GET /v1/tierlist`) ; chaque filtre `null` = défaut du serveur. Rejette si le serveur est injoignable. */
  getTierlist(role: string | null, tier: string | null, max: string | null, patch: string | null): Promise<TierListResponse>;
  /** Classement Challenger/Grandmaster/Maître (`GET /v1/leaderboard`) ; `queue` : `solo` ou `flex`. Rejette si le serveur est injoignable. */
  getLeaderboard(queue: string | null, role: string | null, region: string | null): Promise<LadderResponse>;
  /** Stats d'un champion (`GET /v1/stats/{id}`) ; rejette `not_found` sans données. */
  getChampionStats(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionStats>;
  /** Courbe du champion patch par patch (`GET /v1/champion/{id}/patches`) ; rejette `not_found` si inconnu. */
  getChampionPatches(championId: number, role: string | null, tier: string | null, max: string | null): Promise<ChampionTrend>;
  /** Duels de voie du champion (`GET /v1/champion/{id}/matchups`) ; rejette `not_found` sans données. */
  getChampionMatchups(championId: number, role: string | null, tier: string | null, max: string | null): Promise<MatchupsResponse>;
}

export const metaBridge: MetaBridge = {
  getHome: (tier, max) => invoke<HomeResponse>("get_home", { tier, max }),
  getTierlist: (role, tier, max, patch) => invoke<TierListResponse>("get_tierlist", { role, tier, max, patch }),
  getLeaderboard: (queue, role, region) => invoke<LadderResponse>("get_leaderboard", { queue, role, region }),
  getChampionStats: (championId, role, tier, max) =>
    invoke<ChampionStats>("get_champion_stats", { championId, role, tier, max }),
  getChampionPatches: (championId, role, tier, max) =>
    invoke<ChampionTrend>("get_champion_patches", { championId, role, tier, max }),
  getChampionMatchups: (championId, role, tier, max) =>
    invoke<MatchupsResponse>("get_champion_matchups", { championId, role, tier, max }),
};
