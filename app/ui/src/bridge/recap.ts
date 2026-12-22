import { invoke } from "@tauri-apps/api/core";
import type { Recap } from "../generated/Recap";
import { subscribe } from "./core";

/** Récap de fin de partie, lu par le cœur dans le client League. */
export interface RecapBridge {
  /** Dernière partie terminée, `null` hors fin de partie. */
  getRecap(): Promise<Recap | null>;
  /** Évènement `hpl://recap`. */
  onRecap(cb: (r: Recap | null) => void): () => void;
}

export const recapBridge: RecapBridge = {
  getRecap: () => invoke<Recap | null>("get_recap"),
  onRecap: (cb) => subscribe<Recap | null>("hpl://recap", cb),
};
