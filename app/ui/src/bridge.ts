import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createContext, useContext } from "react";
import type { AppState } from "./generated/AppState";
import type { Catalog } from "./generated/Catalog";
import type { HistoryPage } from "./generated/HistoryPage";
import type { LpHistory } from "./generated/LpHistory";
import type { MyRiotId } from "./generated/MyRiotId";
import type { PlayerProfile } from "./generated/PlayerProfile";
import type { Role } from "./generated/Role";
import type { Settings } from "./generated/Settings";

/** Mise à jour disponible (`check_update`, évènement `hpl://update`). */
export interface UpdateInfo {
  version: string;
  notes: string | null;
}

/** Pont entre l'UI et le cœur Rust (implémenté par `app/src-tauri`). */
export interface Bridge {
  onState(cb: (s: AppState) => void): () => void;
  /** État courant (pour une fenêtre qui vient de s'ouvrir). */
  getState(): Promise<AppState>;
  importNow(): Promise<void>;
  setRole(r: Role): Promise<void>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<void>;
  /** Version de l'application installée. */
  getVersion(): Promise<string>;
  /** Évènement `hpl://update` : une mise à jour a été trouvée. */
  onUpdate(cb: (u: UpdateInfo) => void): () => void;
  /** Recherche une mise à jour ; rejette avec un message français. */
  checkUpdate(): Promise<UpdateInfo | null>;
  /** Télécharge, installe et relance l'application ; rejette avec un message français. */
  installUpdate(): Promise<void>;
  /** Riot ID du joueur (client League, sinon réglage « Mon Riot ID ») ; `null` si inconnu. */
  getMyRiotId(): Promise<MyRiotId | null>;
  /** Noms et images de tout le jeu (vide tant que Data Dragon n'est pas chargé). */
  getCatalog(): Promise<Catalog>;
  /** Les trois suivants rejettent avec un `ProfileErrorKind` (`"not_found"`…). */
  getProfile(gameName: string, tagLine: string): Promise<PlayerProfile>;
  getHistory(puuid: string, start: number): Promise<HistoryPage>;
  getLp(puuid: string): Promise<LpHistory>;
}

function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  let unlisten: (() => void) | null = null;
  let stopped = false;
  listen<T>(event, (e) => cb(e.payload))
    .then((u) => {
      if (stopped) u();
      else unlisten = u;
    })
    .catch((err: unknown) => console.error(`${event} indisponible`, err));
  return () => {
    stopped = true;
    unlisten?.();
  };
}

/** Implémentation Tauri 2 : évènement `hpl://state`, commandes `import_now` etc. */
export const bridge: Bridge = {
  onState: (cb) => subscribe<AppState>("hpl://state", cb),
  onUpdate: (cb) => subscribe<UpdateInfo>("hpl://update", cb),
  getState: () => invoke<AppState>("get_state"),
  importNow: () => invoke<void>("import_now"),
  setRole: (role) => invoke<void>("set_role", { role }),
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings) => invoke<void>("set_settings", { settings }),
  getVersion: () => getVersion(),
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  getMyRiotId: () => invoke<MyRiotId | null>("get_my_riot_id"),
  getCatalog: () => invoke<Catalog>("get_catalog"),
  getProfile: (gameName, tagLine) => invoke<PlayerProfile>("get_profile", { gameName, tagLine }),
  getHistory: (puuid, start) => invoke<HistoryPage>("get_history", { puuid, start }),
  getLp: (puuid) => invoke<LpHistory>("get_lp", { puuid }),
};

export const BridgeContext = createContext<Bridge>(bridge);
export const useBridge = (): Bridge => useContext(BridgeContext);
