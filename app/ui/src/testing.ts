// Outils de test : un faux Bridge piloté à la main.
import { vi } from "vitest";
import type { Bridge, UpdateInfo } from "./bridge";
import type { AppState } from "./generated/AppState";
import type { Catalog } from "./generated/Catalog";
import type { HomeResponse } from "./generated/HomeResponse";
import type { HistoryPage } from "./generated/HistoryPage";
import type { LpHistory } from "./generated/LpHistory";
import type { MyRiotId } from "./generated/MyRiotId";
import type { PlayerProfile } from "./generated/PlayerProfile";
import type { Settings } from "./generated/Settings";
import { sampleCatalog, sampleHistory, sampleHome, sampleLp, sampleProfile, sampleSettings } from "./fixtures";

export type FakeBridge = Bridge & {
  emit(s: AppState): void;
  emitUpdate(u: UpdateInfo): void;
  getVersion: ReturnType<typeof vi.fn<() => Promise<string>>>;
  checkUpdate: ReturnType<typeof vi.fn<() => Promise<UpdateInfo | null>>>;
  installUpdate: ReturnType<typeof vi.fn<() => Promise<void>>>;
  getState: ReturnType<typeof vi.fn<() => Promise<AppState>>>;
  importNow: ReturnType<typeof vi.fn<() => Promise<void>>>;
  setRole: ReturnType<typeof vi.fn<Bridge["setRole"]>>;
  getSettings: ReturnType<typeof vi.fn<() => Promise<Settings>>>;
  setSettings: ReturnType<typeof vi.fn<Bridge["setSettings"]>>;
  getMyRiotId: ReturnType<typeof vi.fn<() => Promise<MyRiotId | null>>>;
  getCatalog: ReturnType<typeof vi.fn<() => Promise<Catalog>>>;
  getProfile: ReturnType<typeof vi.fn<(gameName: string, tagLine: string) => Promise<PlayerProfile>>>;
  getHistory: ReturnType<typeof vi.fn<(puuid: string, start: number, queue: number | null) => Promise<HistoryPage>>>;
  getLp: ReturnType<typeof vi.fn<(puuid: string) => Promise<LpHistory>>>;
  getHome: ReturnType<typeof vi.fn<(tier: string | null, max: string | null) => Promise<HomeResponse>>>;
};

/** `replay: false` : `onState` n'émet pas l'état courant à l'abonnement (seul `getState` le donne). */
export function fakeBridge(
  initial: AppState | null,
  settings: Settings = sampleSettings(),
  { replay = true }: { replay?: boolean } = {},
): FakeBridge {
  const listeners = new Set<(s: AppState) => void>();
  const updateListeners = new Set<(u: UpdateInfo) => void>();
  let current = initial;
  return {
    onState(cb) {
      listeners.add(cb);
      if (replay && current) cb(current);
      return () => listeners.delete(cb);
    },
    onUpdate(cb) {
      updateListeners.add(cb);
      return () => updateListeners.delete(cb);
    },
    emitUpdate(u) {
      updateListeners.forEach((cb) => cb(u));
    },
    getVersion: vi.fn(() => Promise.resolve("0.1.0")),
    checkUpdate: vi.fn(() => Promise.resolve(null)),
    installUpdate: vi.fn(() => Promise.resolve()),
    emit(s) {
      current = s;
      listeners.forEach((cb) => cb(s));
    },
    getState: vi.fn(() => (current ? Promise.resolve(current) : new Promise<AppState>(() => {}))),
    importNow: vi.fn(() => Promise.resolve()),
    setRole: vi.fn(() => Promise.resolve()),
    getSettings: vi.fn(() => Promise.resolve(settings)),
    setSettings: vi.fn(() => Promise.resolve()),
    // Profil : moi = Lavande#EUW (client League), données d'exemple.
    getMyRiotId: vi.fn(() =>
      Promise.resolve<MyRiotId | null>({ riotId: { gameName: "Lavande", tagLine: "EUW" }, source: "client" }),
    ),
    getCatalog: vi.fn(() => Promise.resolve(sampleCatalog())),
    getProfile: vi.fn((gameName: string, tagLine: string) =>
      Promise.resolve(sampleProfile(gameName === "Lavande" ? {} : { gameName, tagLine, puuid: `puuid-${gameName}` })),
    ),
    getHistory: vi.fn((puuid: string, start: number, _queue: number | null) => Promise.resolve(sampleHistory(start, puuid))),
    getLp: vi.fn((puuid: string) => Promise.resolve(sampleLp(puuid))),
    getHome: vi.fn(() => Promise.resolve(sampleHome())),
  };
}
