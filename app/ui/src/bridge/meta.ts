import { invoke } from "@tauri-apps/api/core";
import type { HomeResponse } from "../generated/HomeResponse";

/** Méta du patch servie par le serveur HPL. */
export interface MetaBridge {
  /** Accueil en un appel (`GET /v1/home`) ; `null` = tranche automatique. Rejette si le serveur est injoignable. */
  getHome(tier: string | null, max: string | null): Promise<HomeResponse>;
}

export const metaBridge: MetaBridge = {
  getHome: (tier, max) => invoke<HomeResponse>("get_home", { tier, max }),
};
