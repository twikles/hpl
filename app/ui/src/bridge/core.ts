import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppState } from "../generated/AppState";
import type { ChampionMastery } from "../generated/ChampionMastery";
import type { InviteResult } from "../generated/InviteResult";
import type { Recording } from "../generated/Recording";
import type { RecordingStatus } from "../generated/RecordingStatus";
import type { Role } from "../generated/Role";
import type { Settings } from "../generated/Settings";

/** Mise à jour disponible (`check_update`, évènement `hpl://update`). */
export interface UpdateInfo {
  version: string;
  notes: string | null;
}

/** Sélection, réglages, mise à jour : le cœur de l'application. */
export interface CoreBridge {
  onState(cb: (s: AppState) => void): () => void;
  /** État courant (pour une fenêtre qui vient de s'ouvrir). */
  getState(): Promise<AppState>;
  importNow(): Promise<void>;
  setRole(r: Role): Promise<void>;
  /** Adversaire de voie, pour cette sélection : le build affiché devient celui joué contre lui. */
  setOpponent(championId: number): Promise<void>;
  /** Maîtrise du joueur, lue dans le client ; liste vide s'il est fermé. */
  getChampionMastery(): Promise<ChampionMastery[]>;
  /** Affiche une variante du build (0 = recommandé) ; n'importe rien à lui seul. */
  chooseBuild(runes: number, coreItems: number, page?: number): Promise<void>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<void>;
  getRecordingStatus(): Promise<RecordingStatus>;
  onRecording(cb: (s: RecordingStatus) => void): () => void;
  /** Fichiers enregistrés, le plus récent d'abord. */
  listRecordings(): Promise<Recording[]>;
  openRecordingsFolder(): Promise<void>;
  /** Ouvre les conditions ou la politique de confidentialité dans le navigateur. */
  openLegal(page: "terms" | "privacy"): Promise<void>;
  /** Faux tant qu'aucune adresse n'est fixée : les liens sont masqués. */
  hasLegalPages(): Promise<boolean>;
  /** Mode déplacement de l'overlay actif ? */
  getOverlayEditing(): Promise<boolean>;
  /** Active ou quitte le déplacement ; rend l'état obtenu (faux pendant une partie). */
  setOverlayEditing(editing: boolean): Promise<boolean>;
  onOverlayEditing(cb: (editing: boolean) => void): () => void;
  /** Depuis la fenêtre de déplacement, au clic : elle suit la souris. */
  dragOverlay(): Promise<void>;
  /** `null` sans client League. */
  getGameFullscreen(): Promise<boolean | null>;
  /** Remet l'overlay au bord droit de l'écran. */
  resetOverlayPosition(): Promise<void>;
  /**
   * Importe adresse et clé d'un lien `hpl://join?…`. `confirmed` faux : si des
   * réglages différents existent, rien ne change et le statut est
   * `needs_confirmation`. Rejette avec un code (`unknown_scheme`, `malformed`, `bad_server`, `bad_key`, `too_long`, `save_failed`).
   */
  importInvite(link: string, confirmed: boolean): Promise<InviteResult>;
  /** Copie les journaux dans Téléchargements ; renvoie le chemin du fichier. */
  exportLogs(): Promise<string>;
  /** Efface notes, amis, collection, comptes et réglages de cette machine. */
  resetLocalData(): Promise<void>;
  /** Le serveur HPL répond-il avec la clé des réglages ? Rejette avec le genre de panne. */
  checkServer(): Promise<void>;
  /** « Signaler un problème » : description, version et journaux masqués, au serveur HPL. */
  sendReport(description: string, withCrash: boolean): Promise<void>;
  /** Le lancement précédent s'est terminé sur une panique, pas encore signalée. */
  hasLastCrash(): Promise<boolean>;
  /** Une erreur de l'interface, à écrire au journal. */
  reportUiError(message: string): Promise<void>;
  /** Version de l'application installée. */
  getVersion(): Promise<string>;
  /** La fenêtre est-elle affichée (ni cachée dans la zone de notification, ni réduite) ? */
  isWindowVisible(): Promise<boolean>;
  /** Évènement `hpl://visible`. */
  onWindowVisible(cb: (visible: boolean) => void): () => void;
  /** Évènement `hpl://update` : une mise à jour a été trouvée. */
  onUpdate(cb: (u: UpdateInfo) => void): () => void;
  /** Évènement `hpl://auto-import` : réglage changé dans la zone de notification. */
  onAutoImport(cb: (enabled: boolean) => void): () => void;
  /** Recherche une mise à jour ; rejette avec un message français. */
  checkUpdate(): Promise<UpdateInfo | null>;
  /** Version déjà trouvée, sans nouvelle recherche. */
  getUpdateStatus(): Promise<UpdateInfo | null>;
  /** Télécharge, installe et relance l'application ; rejette avec un message français. */
  installUpdate(): Promise<void>;
}

/** Abonnement à un évènement Tauri ; renvoie la fonction de désabonnement. */
export function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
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

/** Évènement `hpl://state`, commandes `import_now` etc. */
export const coreBridge: CoreBridge = {
  onState: (cb) => subscribe<AppState>("hpl://state", cb),
  onUpdate: (cb) => subscribe<UpdateInfo>("hpl://update", cb),
  onAutoImport: (cb) => subscribe<boolean>("hpl://auto-import", cb),
  getState: () => invoke<AppState>("get_state"),
  importNow: () => invoke<void>("import_now"),
  setRole: (role) => invoke<void>("set_role", { role }),
  setOpponent: (championId) => invoke<void>("set_opponent", { championId }),
  getChampionMastery: () => invoke<ChampionMastery[]>("get_champion_mastery"),
  chooseBuild: (runes, coreItems, page = 0) => invoke<void>("choose_build", { runes, coreItems, page }),
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings) => invoke<void>("set_settings", { settings }),
  getRecordingStatus: () => invoke<RecordingStatus>("get_recording_status"),
  onRecording: (cb) => subscribe<RecordingStatus>("hpl://recording", cb),
  listRecordings: () => invoke<Recording[]>("list_recordings"),
  openRecordingsFolder: () => invoke<void>("open_recordings_folder"),
  openLegal: (page) => invoke<void>("open_legal", { page }),
  hasLegalPages: () => invoke<boolean>("has_legal_pages"),
  getOverlayEditing: () => invoke<boolean>("get_overlay_editing"),
  setOverlayEditing: (editing) => invoke<boolean>("set_overlay_editing", { editing }),
  onOverlayEditing: (cb) => subscribe<boolean>("hpl://overlay-editing", cb),
  dragOverlay: () => invoke<void>("drag_overlay"),
  getGameFullscreen: () => invoke<boolean | null>("get_game_fullscreen"),
  resetOverlayPosition: () => invoke<void>("reset_overlay_position"),
  importInvite: (link, confirmed) => invoke<InviteResult>("import_invite", { link, confirmed }),
  getVersion: () => getVersion(),
  checkServer: () => invoke<void>("check_server"),
  sendReport: (description, withCrash) => invoke<void>("send_report", { description, withCrash }),
  hasLastCrash: () => invoke<boolean>("has_last_crash"),
  reportUiError: (message) => invoke<void>("report_ui_error", { message }),
  exportLogs: () => invoke<string>("export_logs"),
  resetLocalData: () => invoke<void>("reset_local_data"),
  isWindowVisible: () => invoke<boolean>("is_window_visible"),
  onWindowVisible: (cb) => subscribe<boolean>("hpl://visible", cb),
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  getUpdateStatus: () => invoke<UpdateInfo | null>("get_update_status"),
};
