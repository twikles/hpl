import { invoke } from "@tauri-apps/api/core";
import type { CollectionView } from "../generated/CollectionView";

/** Champions et skins du compte connecté, lus dans le client League (lecture seule). */
export interface CollectionBridge {
  /** Lecture fraîche, sinon la dernière gardée sur le PC avec la raison (`issue`). */
  getCollection(): Promise<CollectionView>;
}

export const collectionBridge: CollectionBridge = {
  getCollection: () => invoke<CollectionView>("get_collection"),
};
