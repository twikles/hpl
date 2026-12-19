import { invoke } from "@tauri-apps/api/core";
import type { HomeResponse } from "../generated/HomeResponse";
import type { LadderResponse } from "../generated/LadderResponse";
import type { TierListResponse } from "../generated/TierListResponse";

/** Méta du patch servie par le serveur HPL. */
export interface MetaBridge {
  /** Accueil en un appel (`GET /v1/home`) ; `null` = tranche automatique. Rejette si le serveur est injoignable. */
  getHome(tier: string | null, max: string | null): Promise<HomeResponse>;
  /** Tier list (`GET /v1/tierlist`) ; chaque filtre `null` = défaut du serveur. Rejette si le serveur est injoignable. */
  getTierlist(role: string | null, tier: string | null, max: string | null, patch: string | null): Promise<TierListResponse>;
  /** Classement Challenger/Grandmaster/Maître (`GET /v1/leaderboard`) ; `queue` : `solo` ou `flex`. Rejette si le serveur est injoignable. */
  getLeaderboard(queue: string | null, role: string | null, region: string | null): Promise<LadderResponse>;
}

export const metaBridge: MetaBridge = {
  getHome: (tier, max) => invoke<HomeResponse>("get_home", { tier, max }),
  getTierlist: (role, tier, max, patch) => invoke<TierListResponse>("get_tierlist", { role, tier, max, patch }),
  getLeaderboard: (queue, role, region) => invoke<LadderResponse>("get_leaderboard", { queue, role, region }),
};
