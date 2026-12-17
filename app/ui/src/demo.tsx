// Harnais de démo (dev uniquement, servi par `npm run dev` sur /demo.html) :
// l'UI avec un faux Bridge et des données réalistes. Scénarios : ?scenario=selection|nodata|disconnected|waiting
import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BridgeContext, type Bridge } from "./bridge";
import { sampleSettings, sampleState } from "./fixtures";
import type { AppState } from "./generated/AppState";

const scenario = new URLSearchParams(location.search).get("scenario") ?? "selection";
const states: Record<string, AppState> = {
  selection: sampleState({
    lastImport: { atMs: Date.now() - 2000, result: { runes: "ok", spells: "ok", items: "ok" } },
  }),
  nodata: sampleState({ stats: null, statsError: "no_data" }),
  disconnected: sampleState({ lcu: "disconnected", selection: null, stats: null, labels: null }),
  waiting: sampleState({ lcu: "connected", selection: null, stats: null, labels: null }),
};

let settings = sampleSettings();
let state = states[scenario] ?? states.selection!;
const listeners = new Set<(s: AppState) => void>();
const demo: Bridge = {
  onState(cb) {
    listeners.add(cb);
    cb(state);
    return () => listeners.delete(cb);
  },
  getState: async () => state,
  importNow: () => new Promise((r) => setTimeout(r, 600)),
  setRole: async (role) => {
    state = { ...state, role };
    listeners.forEach((cb) => cb(state));
  },
  getSettings: async () => settings,
  setSettings: async (s) => {
    settings = s;
  },
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BridgeContext.Provider value={demo}>
      <App />
    </BridgeContext.Provider>
  </StrictMode>,
);
