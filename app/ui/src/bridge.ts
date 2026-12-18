import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createContext, useContext } from "react";
import type { AppState } from "./generated/AppState";
import type { Role } from "./generated/Role";
import type { Settings } from "./generated/Settings";

/** Pont entre l'UI et le cœur Rust (implémenté par `app/src-tauri`). */
export interface Bridge {
  onState(cb: (s: AppState) => void): () => void;
  /** État courant (pour une fenêtre qui vient de s'ouvrir). */
  getState(): Promise<AppState>;
  importNow(): Promise<void>;
  setRole(r: Role): Promise<void>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<void>;
}

/** Implémentation Tauri 2 : évènement `hpl://state`, commandes `import_now` etc. */
export const bridge: Bridge = {
  onState(cb) {
    let unlisten: (() => void) | null = null;
    let stopped = false;
    listen<AppState>("hpl://state", (e) => cb(e.payload))
      .then((u) => {
        if (stopped) u();
        else unlisten = u;
      })
      .catch((err: unknown) => console.error("hpl://state indisponible", err));
    return () => {
      stopped = true;
      unlisten?.();
    };
  },
  getState: () => invoke<AppState>("get_state"),
  importNow: () => invoke<void>("import_now"),
  setRole: (role) => invoke<void>("set_role", { role }),
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings) => invoke<void>("set_settings", { settings }),
};

export const BridgeContext = createContext<Bridge>(bridge);
export const useBridge = (): Bridge => useContext(BridgeContext);
