import { getCurrentWindow } from "@tauri-apps/api/window";

/** Boutons de la fenêtre sans cadre (autorisés dans `capabilities/default.json`). */
export interface WindowBridge {
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  /** Demande la fermeture : le cœur la traduit en repli ou en sortie selon les réglages. */
  closeWindow(): Promise<void>;
}

export const windowBridge: WindowBridge = {
  minimizeWindow: () => getCurrentWindow().minimize(),
  toggleMaximizeWindow: () => getCurrentWindow().toggleMaximize(),
  closeWindow: () => getCurrentWindow().close(),
};
