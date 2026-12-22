import { invoke } from "@tauri-apps/api/core";
import type { PlayerNote } from "../generated/PlayerNote";

/** Notes personnelles sur un joueur : gardées sur le PC, jamais envoyées au serveur. */
export interface NotesBridge {
  getPlayerNote(puuid: string): Promise<PlayerNote | null>;
  /** Texte vide : la note est supprimée. Rejette avec un code (`invalid_player`, `too_long`, `full`, `io`). */
  setPlayerNote(puuid: string, text: string): Promise<PlayerNote | null>;
}

export const notesBridge: NotesBridge = {
  getPlayerNote: (puuid) => invoke<PlayerNote | null>("get_player_note", { puuid }),
  setPlayerNote: (puuid, text) => invoke<PlayerNote | null>("set_player_note", { puuid, text }),
};
