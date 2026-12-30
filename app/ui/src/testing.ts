import type { MatchRanks } from "./generated/MatchRanks";
import type { MatchTimeline } from "./generated/MatchTimeline";
import type { ChampionSummary } from "./generated/ChampionSummary";
import type { CounterAdvice } from "./generated/CounterAdvice";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChampionTrend } from "./generated/ChampionTrend";
import type { MatchupsResponse } from "./generated/MatchupsResponse";
import type { RankAverages } from "./generated/RankAverages";
// Outils de test : un faux Bridge piloté à la main.
import { beforeEach, vi } from "vitest";
import type { Bridge, UpdateInfo } from "./bridge";
import type { Friend } from "./generated/Friend";
import type { AccountsState } from "./generated/AccountsState";
import type { CollectionView } from "./generated/CollectionView";
import type { LinkedAccount } from "./generated/LinkedAccount";
import type { AppState } from "./generated/AppState";
import type { Catalog } from "./generated/Catalog";
import type { HomeResponse } from "./generated/HomeResponse";
import type { ChampionRotation } from "./generated/ChampionRotation";
import type { LiveDetails } from "./generated/LiveDetails";
import type { LiveGame } from "./generated/LiveGame";
import type { PatchChanges } from "./generated/PatchChanges";
import type { LadderResponse } from "./generated/LadderResponse";
import type { TierListResponse } from "./generated/TierListResponse";
import type { SeasonImport } from "./generated/SeasonImport";
import type { SeasonStats } from "./generated/SeasonStats";
import type { HistoryPage } from "./generated/HistoryPage";
import type { LpHistory } from "./generated/LpHistory";
import type { MyRiotId } from "./generated/MyRiotId";
import type { PlayerProfile } from "./generated/PlayerProfile";
import type { Recap } from "./generated/Recap";
import type { Settings } from "./generated/Settings";
import { sampleCatalog, sampleCollection, sampleHistory, sampleHome, sampleLadder, sampleLp, sampleMatchRanks, sampleTimeline, samplePatchChanges, sampleRotation, sampleProfile, sampleSettings, sampleTierlist } from "./fixtures";

export type FakeBridge = Bridge & {
  /** Fenêtre cachée ou réaffichée par la coque. */
  emitVisible(v: boolean): void;
  isWindowVisible: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  emit(s: AppState): void;
  emitUpdate(u: UpdateInfo): void;
  emitAutoImport(enabled: boolean): void;
  emitRecap(r: Recap | null): void;
  getRecap: ReturnType<typeof vi.fn<() => Promise<Recap | null>>>;
  exportLogs: ReturnType<typeof vi.fn<Bridge["exportLogs"]>>;
  resetLocalData: ReturnType<typeof vi.fn<Bridge["resetLocalData"]>>;
  getVersion: ReturnType<typeof vi.fn<() => Promise<string>>>;
  checkServer: ReturnType<typeof vi.fn<Bridge["checkServer"]>>;
  sendReport: ReturnType<typeof vi.fn<Bridge["sendReport"]>>;
  hasLastCrash: ReturnType<typeof vi.fn<Bridge["hasLastCrash"]>>;
  reportUiError: ReturnType<typeof vi.fn<Bridge["reportUiError"]>>;
  checkUpdate: ReturnType<typeof vi.fn<() => Promise<UpdateInfo | null>>>;
  importInvite: ReturnType<typeof vi.fn<Bridge["importInvite"]>>;
  installUpdate: ReturnType<typeof vi.fn<() => Promise<void>>>;
  getUpdateStatus: ReturnType<typeof vi.fn<Bridge["getUpdateStatus"]>>;
  getState: ReturnType<typeof vi.fn<() => Promise<AppState>>>;
  importNow: ReturnType<typeof vi.fn<() => Promise<void>>>;
  chooseBuild: ReturnType<typeof vi.fn<Bridge["chooseBuild"]>>;
  setRole: ReturnType<typeof vi.fn<Bridge["setRole"]>>;
  setOpponent: ReturnType<typeof vi.fn<Bridge["setOpponent"]>>;
  getChampionMastery: ReturnType<typeof vi.fn<Bridge["getChampionMastery"]>>;
  getRecordingStatus: ReturnType<typeof vi.fn<Bridge["getRecordingStatus"]>>;
  onRecording: ReturnType<typeof vi.fn<Bridge["onRecording"]>>;
  listRecordings: ReturnType<typeof vi.fn<Bridge["listRecordings"]>>;
  openRecordingsFolder: ReturnType<typeof vi.fn<Bridge["openRecordingsFolder"]>>;
  openLegal: ReturnType<typeof vi.fn<Bridge["openLegal"]>>;
  hasLegalPages: ReturnType<typeof vi.fn<Bridge["hasLegalPages"]>>;
  getOverlayEditing: ReturnType<typeof vi.fn<Bridge["getOverlayEditing"]>>;
  setOverlayEditing: ReturnType<typeof vi.fn<Bridge["setOverlayEditing"]>>;
  onOverlayEditing: ReturnType<typeof vi.fn<Bridge["onOverlayEditing"]>>;
  dragOverlay: ReturnType<typeof vi.fn<Bridge["dragOverlay"]>>;
  getGameFullscreen: ReturnType<typeof vi.fn<Bridge["getGameFullscreen"]>>;
  resetOverlayPosition: ReturnType<typeof vi.fn<Bridge["resetOverlayPosition"]>>;
  getSettings: ReturnType<typeof vi.fn<() => Promise<Settings>>>;
  setSettings: ReturnType<typeof vi.fn<Bridge["setSettings"]>>;
  getMyRiotId: ReturnType<typeof vi.fn<() => Promise<MyRiotId | null>>>;
  getCatalog: ReturnType<typeof vi.fn<() => Promise<Catalog>>>;
  getProfile: ReturnType<typeof vi.fn<(gameName: string, tagLine: string) => Promise<PlayerProfile>>>;
  getHistory: ReturnType<typeof vi.fn<(puuid: string, start: number, queue: number | null, expectGame?: number) => Promise<HistoryPage>>>;
  getLp: ReturnType<typeof vi.fn<(puuid: string) => Promise<LpHistory>>>;
  getMatchTimeline: ReturnType<typeof vi.fn<(matchId: string) => Promise<MatchTimeline>>>;
  getMetPlayers: ReturnType<typeof vi.fn<Bridge["getMetPlayers"]>>;
  getMatchRanks: ReturnType<typeof vi.fn<(matchId: string) => Promise<MatchRanks>>>;
  getEarlyDeaths: ReturnType<typeof vi.fn<Bridge["getEarlyDeaths"]>>;
  refreshProfile: ReturnType<typeof vi.fn<Bridge["refreshProfile"]>>;
  getPlayerMastery: ReturnType<typeof vi.fn<Bridge["getPlayerMastery"]>>;
  getTierlist: ReturnType<
    typeof vi.fn<(role: string | null, tier: string | null, max: string | null, patch: string | null, offMeta?: boolean, days?: number | null) => Promise<TierListResponse>>
  >;
  getLeaderboard: ReturnType<typeof vi.fn<(queue: string | null, role: string | null, region: string | null) => Promise<LadderResponse>>>;
  getDamageMix: ReturnType<typeof vi.fn<Bridge["getDamageMix"]>>;
  getRotation: ReturnType<typeof vi.fn<() => Promise<ChampionRotation>>>;
  requestSeasonImport: ReturnType<typeof vi.fn<(puuid: string) => Promise<SeasonImport>>>;
  cancelSeasonImport: ReturnType<typeof vi.fn<(puuid: string) => Promise<SeasonImport>>>;
  getSeasonStats: ReturnType<typeof vi.fn<(puuid: string, queue: number | null) => Promise<SeasonStats>>>;
  getPatchChanges: ReturnType<typeof vi.fn<() => Promise<PatchChanges>>>;
  getLiveGame: ReturnType<typeof vi.fn<(puuid: string) => Promise<LiveGame>>>;
  setLiveRole: ReturnType<typeof vi.fn<Bridge["setLiveRole"]>>;
  getLiveBoard: ReturnType<typeof vi.fn<Bridge["getLiveBoard"]>>;
  getLivePlayers: ReturnType<typeof vi.fn<(puuid: string) => Promise<LiveDetails>>>;
  getCurrentPick: ReturnType<typeof vi.fn<Bridge["getCurrentPick"]>>;
  getChampionStats: ReturnType<typeof vi.fn<Bridge["getChampionStats"]>>;
  getChampionDetails: ReturnType<typeof vi.fn<Bridge["getChampionDetails"]>>;
  getChampionSynergies: ReturnType<typeof vi.fn<Bridge["getChampionSynergies"]>>;
  getChampionSouls: ReturnType<typeof vi.fn<Bridge["getChampionSouls"]>>;
  getStudio: ReturnType<typeof vi.fn<Bridge["getStudio"]>>;
  getStudioOverview: ReturnType<typeof vi.fn<Bridge["getStudioOverview"]>>;
  getChampionPlayers: ReturnType<typeof vi.fn<Bridge["getChampionPlayers"]>>;
  getOtps: ReturnType<typeof vi.fn<Bridge["getOtps"]>>;
  getPros: ReturnType<typeof vi.fn<Bridge["getPros"]>>;
  getProBuilds: ReturnType<typeof vi.fn<Bridge["getProBuilds"]>>;
  getDuo: ReturnType<typeof vi.fn<Bridge["getDuo"]>>;
  getDuoPairs: ReturnType<typeof vi.fn<Bridge["getDuoPairs"]>>;
  getChampionSkins: ReturnType<typeof vi.fn<Bridge["getChampionSkins"]>>;
  getChampionKit: ReturnType<typeof vi.fn<Bridge["getChampionKit"]>>;
  getChampionPatches: ReturnType<typeof vi.fn<(championId: number, role: string | null, tier: string | null, max: string | null) => Promise<ChampionTrend>>>;
  getChampionMatchups: ReturnType<typeof vi.fn<(championId: number, role: string | null, tier: string | null, max: string | null, widen?: boolean) => Promise<MatchupsResponse>>>;
  getChampionAverages: ReturnType<typeof vi.fn<(championId: number, role: string | null, tier: string | null, max: string | null) => Promise<RankAverages>>>;
  getCounters: ReturnType<typeof vi.fn<(opponentId: number, role: string, tier: string | null, max: string | null, recent: ChampionSummary[]) => Promise<CounterAdvice>>>;
  getHome: ReturnType<typeof vi.fn<(tier: string | null, max: string | null) => Promise<HomeResponse>>>;
  listAccounts: ReturnType<typeof vi.fn<() => Promise<AccountsState>>>;
  addAccount: ReturnType<typeof vi.fn<(gameName: string, tagLine: string) => Promise<AccountsState>>>;
  removeAccount: ReturnType<typeof vi.fn<(gameName: string, tagLine: string) => Promise<AccountsState>>>;
  setActiveAccount: ReturnType<typeof vi.fn<(gameName: string, tagLine: string) => Promise<AccountsState>>>;
  getPlayerNote: ReturnType<typeof vi.fn<Bridge["getPlayerNote"]>>;
  setPlayerNote: ReturnType<typeof vi.fn<Bridge["setPlayerNote"]>>;
  listFriends: ReturnType<typeof vi.fn<Bridge["listFriends"]>>;
  addFriend: ReturnType<typeof vi.fn<Bridge["addFriend"]>>;
  removeFriend: ReturnType<typeof vi.fn<Bridge["removeFriend"]>>;
  getFriendGame: ReturnType<typeof vi.fn<Bridge["getFriendGame"]>>;
  getCollection: ReturnType<typeof vi.fn<() => Promise<CollectionView>>>;
};

/** Compte lié d'exemple. */
export const sampleAccount = (gameName = "Lavande", over: Partial<LinkedAccount> = {}): LinkedAccount => ({
  riotId: { gameName, tagLine: "EUW" },
  puuid: gameName === "Lavande" ? "puuid-me" : `puuid-${gameName}`,
  region: "EUW1",
  profileIconId: 5367,
  summonerLevel: 312,
  lastUsedMs: 0,
  origin: gameName === "Lavande" ? "client" : "manual",
  ...over,
});

/** `replay: false` : `onState` n'émet pas l'état courant à l'abonnement (seul `getState` le donne). */
export function fakeBridge(
  initial: AppState | null,
  settings: Settings = sampleSettings(),
  { replay = true, accounts: initialAccounts }: { replay?: boolean; accounts?: AccountsState } = {},
): FakeBridge {
  // Comptes liés : un état modifiable par les commandes, comme les réglages réels.
  let accountsState: AccountsState = initialAccounts ?? {
    accounts: [sampleAccount()],
    active: { gameName: "Lavande", tagLine: "EUW" },
  };
  const sameId = (a: { gameName: string; tagLine: string }, g: string, tg: string) => a.gameName === g && a.tagLine === tg;
  // Amis suivis : même principe, la liste vit dans le faux pont.
  let friends: Friend[] = [];
  const listeners = new Set<(s: AppState) => void>();
  const visibleListeners = new Set<(v: boolean) => void>();
  const updateListeners = new Set<(u: UpdateInfo) => void>();
  const recapListeners = new Set<(r: Recap | null) => void>();
  const autoImportListeners = new Set<(on: boolean) => void>();
  let current = initial;
  const fake: FakeBridge = {
    onAutoImport(cb) {
      autoImportListeners.add(cb);
      return () => autoImportListeners.delete(cb);
    },
    emitAutoImport(enabled) {
      autoImportListeners.forEach((cb) => cb(enabled));
    },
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
    isWindowVisible: vi.fn(() => Promise.resolve(true)),
    onWindowVisible(cb) {
      visibleListeners.add(cb);
      return () => visibleListeners.delete(cb);
    },
    emitVisible(v) {
      visibleListeners.forEach((cb) => cb(v));
    },
    onRecap(cb) {
      recapListeners.add(cb);
      return () => recapListeners.delete(cb);
    },
    emitRecap(r) {
      recapListeners.forEach((cb) => cb(r));
    },
    getRecap: vi.fn(() => Promise.resolve<Recap | null>(null)),
    getVersion: vi.fn(() => Promise.resolve("0.1.0")),
    checkServer: vi.fn(() => Promise.resolve()),
    sendReport: vi.fn(() => Promise.resolve()),
    hasLastCrash: vi.fn(() => Promise.resolve(false)),
    reportUiError: vi.fn(() => Promise.resolve()),
    exportLogs: vi.fn(() => Promise.resolve("C:/Users/moi/Downloads/hpl-journaux-1.log")),
    resetLocalData: vi.fn(() => Promise.resolve()),
    checkUpdate: vi.fn(() => Promise.resolve(null)),
    importInvite: vi.fn(() => Promise.resolve({ status: "imported" as const, serverUrl: "http://nas:8787" })),
    installUpdate: vi.fn(() => Promise.resolve()),
    getUpdateStatus: vi.fn(() => Promise.resolve(null)),
    minimizeWindow: vi.fn(() => Promise.resolve()),
    toggleMaximizeWindow: vi.fn(() => Promise.resolve()),
    closeWindow: vi.fn(() => Promise.resolve()),
    emit(s) {
      current = s;
      listeners.forEach((cb) => cb(s));
    },
    getState: vi.fn(() => (current ? Promise.resolve(current) : new Promise<AppState>(() => {}))),
    importNow: vi.fn(() => Promise.resolve()),
    setRole: vi.fn(() => Promise.resolve()),
    setOpponent: vi.fn(() => Promise.resolve()),
    getChampionMastery: vi.fn(() => Promise.resolve([])),
    getRecordingStatus: vi.fn(() => Promise.resolve({ state: "off" as const, usedBytes: 0, maxBytes: 20_000_000_000 })),
    onRecording: vi.fn(() => () => {}),
    listRecordings: vi.fn(() => Promise.resolve([])),
    openRecordingsFolder: vi.fn(() => Promise.resolve()),
    openLegal: vi.fn(() => Promise.resolve()),
    hasLegalPages: vi.fn(() => Promise.resolve(false)),
    getOverlayEditing: vi.fn(() => Promise.resolve(false)),
    setOverlayEditing: vi.fn((editing: boolean) => Promise.resolve(editing)),
    onOverlayEditing: vi.fn(() => () => {}),
    dragOverlay: vi.fn(() => Promise.resolve()),
    getGameFullscreen: vi.fn(() => Promise.resolve(null)),
    resetOverlayPosition: vi.fn(() => Promise.resolve()),
    chooseBuild: vi.fn(() => Promise.resolve()),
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
    getHistory: vi.fn((puuid: string, start: number, _queue: number | null, _expectGame?: number) => Promise.resolve(sampleHistory(start, puuid))),
    getLp: vi.fn((puuid: string) => Promise.resolve(sampleLp(puuid))),
    getMatchTimeline: vi.fn((_matchId: string) => Promise.resolve(sampleTimeline())),
    getMetPlayers: vi.fn(() => Promise.resolve({ players: [], truncated: false })),
    getMatchRanks: vi.fn((_matchId: string) => Promise.resolve(sampleMatchRanks())),
    getEarlyDeaths: vi.fn(() => Promise.reject("not_found")),
    // Une relecture est d'abord une lecture de profil.
    refreshProfile: vi.fn((gameName: string, tagLine: string): Promise<PlayerProfile> => fake.getProfile(gameName, tagLine)),
    getPlayerMastery: vi.fn(() => Promise.reject("server")),
    getHome: vi.fn(() => Promise.resolve(sampleHome())),
    getDamageMix: vi.fn(() => Promise.reject("not_found")),
    getRotation: vi.fn(() => Promise.resolve(sampleRotation())),
    getPatchChanges: vi.fn(() => Promise.resolve(samplePatchChanges())),
    requestSeasonImport: vi.fn(() => Promise.reject("not_found")),
    cancelSeasonImport: vi.fn(() => Promise.reject("not_found")),
    getSeasonStats: vi.fn(() => Promise.reject("not_found")),
    getLiveGame: vi.fn(() => Promise.reject("not_found")),
    setLiveRole: vi.fn(() => Promise.resolve()),
    getLiveBoard: vi.fn(() => Promise.resolve([])),
    getLivePlayers: vi.fn(() => Promise.reject("not_found")),
    getCurrentPick: vi.fn(() => Promise.resolve(null)),
    getLeaderboard: vi.fn(() => Promise.resolve(sampleLadder())),
    getChampionStats: vi.fn(() => Promise.reject("not_found")),
    getChampionDetails: vi.fn(() => Promise.reject("not_found")),
    getChampionSynergies: vi.fn(() => Promise.reject("not_found")),
    getChampionSouls: vi.fn(() => Promise.reject("not_found")),
    getStudio: vi.fn(() => Promise.reject("not_found")),
    getStudioOverview: vi.fn(() => Promise.reject("not_found")),
    getChampionPlayers: vi.fn(() => Promise.reject("not_found")),
    getOtps: vi.fn(() => Promise.reject("not_found")),
    getPros: vi.fn(() => Promise.reject("not_found")),
    getProBuilds: vi.fn(() => Promise.reject("not_found")),
    getDuo: vi.fn(() => Promise.reject("not_found")),
    getDuoPairs: vi.fn(() => Promise.reject("not_found")),
    getChampionSkins: vi.fn(() => Promise.resolve([{ number: 4, name: "Ahri popstar" }, { number: 14, name: "Ahri gardienne des étoiles" }])),
    getChampionKit: vi.fn(() => Promise.resolve([])),
    getChampionPatches: vi.fn(() => Promise.reject("not_found")),
    getChampionMatchups: vi.fn(() => Promise.reject("not_found")),
    getChampionAverages: vi.fn(() => Promise.reject("not_found")),
    getCounters: vi.fn(() => Promise.reject("not_found")),
    getTierlist: vi.fn((_role: string | null, _tier: string | null, _max: string | null, _patch: string | null, _offMeta?: boolean, days?: number | null) =>
      Promise.resolve(days ? { ...sampleTierlist(), patch: "", previousPatch: null, days, sinceMs: Date.now() - 9 * 86_400_000 } : sampleTierlist()),
    ),
    getPlayerNote: vi.fn((_puuid: string) => Promise.resolve(null)),
    setPlayerNote: vi.fn((_puuid: string, text: string) => Promise.resolve(text ? { text, updatedAtMs: 1 } : null)),
    listFriends: vi.fn(() => Promise.resolve(friends)),
    addFriend: vi.fn<Bridge["addFriend"]>((puuid, riotId, profileIconId, region) => {
      friends = [...friends.filter((f) => f.puuid !== puuid), { puuid, riotId, profileIconId, addedAtMs: 1, ...(region && { region }) }];
      return Promise.resolve(friends);
    }),
    removeFriend: vi.fn<Bridge["removeFriend"]>((puuid) => {
      friends = friends.filter((f) => f.puuid !== puuid);
      return Promise.resolve(friends);
    }),
    getFriendGame: vi.fn<Bridge["getFriendGame"]>(() => Promise.reject("not_found")),
    getCollection: vi.fn(() => Promise.resolve<CollectionView>({ collection: sampleCollection(), issue: null })),
    listAccounts: vi.fn(() => Promise.resolve(accountsState)),
    addAccount: vi.fn((gameName: string, tagLine: string) => {
      const added = { ...sampleAccount(gameName), riotId: { gameName, tagLine }, origin: "manual" as const };
      accountsState = { accounts: [...accountsState.accounts, added], active: added.riotId };
      return Promise.resolve(accountsState);
    }),
    removeAccount: vi.fn((gameName: string, tagLine: string) => {
      const accounts = accountsState.accounts.filter((a) => !sameId(a.riotId, gameName, tagLine));
      const active =
        accountsState.active && sameId(accountsState.active, gameName, tagLine)
          ? (accounts[0]?.riotId ?? null)
          : accountsState.active;
      accountsState = { accounts, active };
      return Promise.resolve(accountsState);
    }),
    setActiveAccount: vi.fn((gameName: string, tagLine: string) => {
      accountsState = { ...accountsState, active: { gameName, tagLine } };
      return Promise.resolve(accountsState);
    }),
  };
  return fake;
}

/** Ouvre la liste dessinée `box` et choisit l'option de cette valeur (ou de ce texte). */
export function choose(box: HTMLElement, wanted: string | HTMLElement): void {
  const root = box.parentElement!;
  fireEvent.click(box);
  const found = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
    typeof wanted === "string" ? o.dataset.value === wanted || o.textContent === wanted : o.textContent === wanted.textContent,
  );
  if (!found) throw new Error(`no option ${String(typeof wanted === "string" ? wanted : wanted.textContent)}`);
  fireEvent.click(found);
}

/** Les options de la liste dessinée `box`, dans l'ordre (ouverte puis refermée). */
export function optionsOf(box: HTMLElement): HTMLElement[] {
  const root = box.parentElement!;
  fireEvent.click(box);
  const found = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  fireEvent.keyDown(within(root).getByRole("combobox"), { key: "Escape" });
  return found;
}

/** Ouvre une page des réglages, et au besoin sa section « Avancé ». */
export async function settingsPage(name: string, { advanced = false } = {}) {
  const nav = await screen.findByRole("navigation", { name: "Rubriques des réglages" });
  await userEvent.click(within(nav).getByRole("button", { name }));
  if (advanced) await userEvent.click(screen.getByRole("button", { name: "Avancé" }));
}

// ---- Barre du haut : cinq écrans toujours visibles, les autres sous « Plus » ----
const navBar = () => screen.getByRole("navigation", { name: "Navigation" });
const inMenu = (el: HTMLElement) => el.closest(".kn-menu") !== null;
/** Le menu reste monté le temps de sa sortie, inerte : un clic n'y ferait rien, ou tomberait dans le vide. */
const usable = (b: HTMLElement) => !b.hasAttribute("aria-expanded") && !b.closest("[inert]");

/** L'entrée d'un écran, le menu « Plus » ouvert au besoin. */
export async function navItem(name: string | RegExp): Promise<HTMLElement> {
  const entry = () => within(navBar()).queryAllByRole("button", { name }).find(usable);
  if (!entry()) await userEvent.click(within(navBar()).getAllByRole("button").find((b) => b.hasAttribute("aria-expanded"))!);
  return waitFor(() => entry() ?? Promise.reject(new Error(`pas d'entrée ${String(name)}`)));
}

/** Ouvre un écran par la barre du haut. */
export async function openScreen(name: string | RegExp): Promise<void> {
  await screen.findByRole("navigation", { name: "Navigation" });
  await userEvent.click(await navItem(name));
}

/** Ouvre mon profil par le menu « Plus » : son entrée n'existe qu'une fois le compte connu. */
export async function openMyProfile(): Promise<void> {
  const nav = await screen.findByRole("navigation", { name: "Navigation" });
  const more = within(nav).getAllByRole("button").find((b) => b.hasAttribute("aria-expanded"))!;
  if (more.getAttribute("aria-expanded") === "false") await userEvent.click(more);
  await userEvent.click(await within(nav).findByRole("button", { name: /^Mon profil : / }));
}

/** Écran marqué comme courant dans la barre du haut (réglages compris). */
export const shownScreen = () => {
  const el = [...document.querySelectorAll<HTMLElement>('header [aria-current="page"]')].find((b) => !inMenu(b));
  return el?.getAttribute("aria-label") ?? el?.textContent;
};

/** La tier list s'ouvre en étagères : ces tests lisent son tableau, choix gardé d'une visite à l'autre. */
export const withTierTable = () => beforeEach(() => localStorage.setItem("hpl.tierView", "table"));
