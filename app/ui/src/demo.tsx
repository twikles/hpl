// Harnais de démo (dev uniquement, servi par `npm run dev` sur /demo.html) :
// l'UI avec un faux Bridge et des données réalistes.
// Scénarios : ?scenario=selection|loading|nodata|disconnected|waiting.
// Touche « c » : change de champion (fondu de la splash art).
import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BridgeContext, type Bridge } from "./bridge";
import { sampleLabels, sampleSettings, sampleState, sampleStats } from "./fixtures";
import type { AppState } from "./generated/AppState";

const scenario = new URLSearchParams(location.search).get("scenario") ?? "selection";
const states: Record<string, AppState> = {
  selection: sampleState({
    lastImport: { atMs: Date.now() - 2000, result: { runes: "ok", spells: "ok", items: "ok" } },
  }),
  loading: sampleState({ stats: null, loading: true }),
  nodata: sampleState({ stats: null, statsError: "no_data" }),
  disconnected: sampleState({ lcu: "disconnected", selection: null, stats: null, labels: null }),
  waiting: sampleState({ lcu: "connected", selection: null, stats: null, labels: null }),
};

let settings = sampleSettings();
let state = states[scenario] ?? states.selection!;
const listeners = new Set<(s: AppState) => void>();
const push = (over: Partial<AppState>) => {
  state = { ...state, ...over };
  listeners.forEach((cb) => cb(state));
};
const demo: Bridge = {
  onState(cb) {
    listeners.add(cb);
    cb(state);
    return () => listeners.delete(cb);
  },
  getState: async () => state,
  importNow: () =>
    new Promise((r) =>
      setTimeout(() => {
        const ok = Math.random() > 0.3;
        push({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: ok ? "ok" : "error" } } });
        r();
      }, 900),
    ),
  setRole: async (role) => {
    // Comme le cœur : stats rechargées au changement de rôle.
    const stats = state.stats;
    push({ role, stats: null, loading: true });
    setTimeout(() => push({ stats: stats ?? sampleStats(), loading: false }), 700);
  },
  onUpdate: () => () => {},
  getVersion: async () => "0.1.0",
  checkUpdate: async () => null,
  installUpdate: async () => {},
  getSettings: async () => settings,
  setSettings: async (s) => {
    settings = s;
  },
};

const CHAMPS = [
  ["Ahri", 103],
  ["Jinx", 222],
  ["Thresh", 412],
] as const;
let champ = 0;
addEventListener("keydown", (e) => {
  if (e.key !== "c" || !state.selection) return;
  champ = (champ + 1) % CHAMPS.length;
  const [key, id] = CHAMPS[champ]!;
  const labels = sampleLabels();
  push({
    selection: { ...state.selection, championId: id },
    labels: {
      ...labels,
      championName: key,
      championImage: labels.championImage.replace("Ahri", key),
      championSplash: labels.championSplash.replace("Ahri", key),
    },
  });
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BridgeContext.Provider value={demo}>
      <App />
    </BridgeContext.Provider>
  </StrictMode>,
);
