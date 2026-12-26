// Réponses du serveur HPL gardées sur la machine : la dernière s'affiche tout de
// suite, deux demandes identiques n'en font qu'une et une réponse récente n'est
// pas redemandée. Jamais la clé d'accès sur disque ; « Réinitialiser les données
// locales » (localStorage.clear) efface tout.
import { recordDuels } from "../components/selection/duels";
import type { MatchSummary } from "../generated/MatchSummary";
import type { Bridge } from "./index";

/** Durée pendant laquelle une réponse gardée suffit ; 0 : toujours redemandée. */
const FRESH = 5 * 60_000;
const KEPT = {
  getHome: 60_000,
  getTierlist: FRESH,
  getDuo: FRESH,
  getDuoPairs: FRESH,
  getLeaderboard: FRESH,
  getDamageMix: FRESH,
  getRotation: FRESH,
  getPatchChanges: FRESH,
  getChampionStats: FRESH,
  getChampionDetails: FRESH,
  getChampionMatchups: FRESH,
  getChampionSouls: FRESH,
  getStudio: FRESH,
  getStudioOverview: FRESH,
  getChampionPlayers: FRESH,
  getOtps: FRESH,
  getPros: FRESH,
  getProBuilds: FRESH,
  getChampionSynergies: FRESH,
  getChampionAverages: FRESH,
  getChampionPatches: FRESH,
  getProfile: 0,
  getLp: 0,
} as const satisfies Partial<Record<keyof Bridge, number>>;

export type KeptMethod = keyof typeof KEPT;

/** Dernière réponse gardée, sans rien demander. */
export type Peek = <M extends KeptMethod>(method: M, ...args: Parameters<Bridge[M]>) => Awaited<ReturnType<Bridge[M]>> | undefined;

const PREFIX = "hpl.rsp.";
const INDEX = `${PREFIX}index`;
const SERVER = `${PREFIX}server`;
const MAX_ENTRIES = 60;
const MAX_ENTRY = 400_000;
const MAX_TOTAL = 2_000_000;
/** Au-delà, une réponse n'est plus montrée (patch passé). */
const MAX_AGE = 7 * 86_400_000;

type Index = [key: string, at: number, size: number][];

/** Adresse sans identifiant ni mot de passe. */
const clean = (url: string) => url.trim().replace(/\/+$/, "").replace(/\/\/[^/@]*@/, "//");

export function cachedBridge(base: Bridge, storage: Storage = localStorage, now: () => number = Date.now): Bridge {
  const pending = new Map<string, Promise<unknown>>();
  // Change à chaque effacement : une réponse partie avant n'est pas écrite après.
  let generation = 0;
  let accessKey: string | null = null;
  let region: string | null = null;
  // Réponses à redemander même récentes (« Recharger l'écran »).
  const expired = new Set<string>();

  const index = (): Index => {
    try {
      const read: unknown = JSON.parse(storage.getItem(INDEX) ?? "[]");
      return Array.isArray(read) ? (read as Index) : [];
    } catch {
      return [];
    }
  };
  const save = (next: Index) => storage.setItem(INDEX, JSON.stringify(next));
  const forget = (key: string) => {
    storage.removeItem(PREFIX + key);
    save(index().filter(([k]) => k !== key));
  };
  const clear = () => {
    generation += 1;
    pending.clear();
    for (const [key] of index()) storage.removeItem(PREFIX + key);
    storage.removeItem(INDEX);
  };

  const read = (key: string): { at: number; data: unknown } | undefined => {
    try {
      const kept = JSON.parse(storage.getItem(PREFIX + key) ?? "null") as { at: number; data: unknown } | null;
      return kept && now() - kept.at < MAX_AGE ? kept : undefined;
    } catch {
      return undefined;
    }
  };

  const write = (key: string, data: unknown) => {
    const body = JSON.stringify({ at: now(), data });
    if (body.length > MAX_ENTRY) return forget(key);
    const next: Index = [...index().filter(([k]) => k !== key), [key, now(), body.length]];
    let total = next.reduce((sum, [, , size]) => sum + size, 0);
    while (next.length > MAX_ENTRIES || total > MAX_TOTAL) {
      const [old, , size] = next.shift()!;
      storage.removeItem(PREFIX + old);
      total -= size;
    }
    try {
      storage.setItem(PREFIX + key, body);
      save(next);
    } catch (err) {
      // Stockage plein : on repart de zéro plutôt que de garder un cache bancal.
      console.error("cache des réponses", err);
      clear();
    }
  };

  // L'adresse telle que les réponses sont rangées ; l'EUW garde celles d'avant les régions.
  const serverOf = (url: string, of: string) => (of === "kr" ? `${clean(url)}#kr` : clean(url));
  const useServer = (url: string, key: string, of: string) => {
    // Une réponse de l'autre région encore en route ne doit pas être écrite.
    if ((accessKey !== null && accessKey !== key) || (region !== null && region !== of)) clear();
    accessKey = key;
    region = of;
    storage.setItem(SERVER, serverOf(url, of));
  };
  const keyOf = (server: string, method: string, args: unknown[]) => JSON.stringify([server, method, ...args]);

  const call = (method: KeptMethod, args: unknown[]): Promise<unknown> => {
    const id = JSON.stringify([method, ...args]);
    const running = pending.get(id);
    if (running) return running;
    const started = generation;
    const ask = () => (base[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    const run = (async () => {
      // Relu à chaque fois : l'adresse peut changer sans passer par les réglages (invitation).
      const settings = await base.getSettings().catch(() => null);
      if (!settings?.serverUrl) return ask();
      const key = keyOf(serverOf(settings.serverUrl, settings.region), method, args);
      if (started === generation) useServer(settings.serverUrl, settings.accessKey, settings.region);
      const kept = read(key);
      if (kept && !expired.has(key) && now() - kept.at < KEPT[method]) return kept.data;
      const asked = generation;
      try {
        const data = await ask();
        if (asked === generation) write(key, data);
        expired.delete(key);
        return data;
      } catch (err) {
        if (err === "unauthorized" || err === "not_found") forget(key);
        throw err;
      }
    })();
    pending.set(id, run);
    const done = () => {
      if (pending.get(id) === run) pending.delete(id);
    };
    void run.then(done, done);
    return run;
  };

  const peek = ((method: KeptMethod, ...args: unknown[]) => {
    const server = storage.getItem(SERVER);
    return server ? read(keyOf(server, method, args))?.data : undefined;
  }) as Peek;

  const noteDuels = (puuid: string, matches: MatchSummary[]) => {
    base
      .listAccounts()
      .then(({ accounts }) => {
        if (accounts.some((a) => a.puuid === puuid)) recordDuels(puuid, matches);
      })
      .catch((err: unknown) => console.error("bilan par adversaire", err));
  };

  const methods = Object.fromEntries((Object.keys(KEPT) as KeptMethod[]).map((m) => [m, (...args: unknown[]) => call(m, args)]));

  return {
    ...base,
    ...(methods as Pick<Bridge, KeptMethod>),
    peek,
    // Les parties lues en passant tiennent mon bilan par adversaire ; celles des autres, non.
    getHistory: async (puuid, ...rest) => {
      const page = await base.getHistory(puuid, ...rest);
      noteDuels(puuid, page.matches);
      return page;
    },
    expire: () => {
      for (const [key] of index()) expired.add(key);
    },
    setSettings: async (next) => {
      await base.setSettings(next);
      useServer(next.serverUrl, next.accessKey, next.region);
    },
    resetLocalData: async () => {
      await base.resetLocalData();
      clear();
      storage.removeItem(SERVER);
    },
  };
}
