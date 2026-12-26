// Historique de navigation interne (précédent / suivant) : des fonctions pures.
import type { OpenMatch } from "./components/match/match-data";
import type { RiotId } from "./generated/RiotId";
import type { Role } from "./generated/Role";
import type { Tab } from "./tabs";

/** Ce qu'il faut pour réafficher un écran. */
export interface NavEntry {
  tab: Tab;
  championId: number | null;
  /** Voie demandée avec le champion. */
  championRole?: Role | null;
  friend: RiotId | null;
  /** Partie ouverte en détail (Historique) ; absente ou `null` : la liste. */
  match?: OpenMatch | null;
  /** Adversaire du duel (écran Matchups). */
  opponentId?: number | null;
  /** Onglet intérieur de l'écran (Profil, Collection) ; absent ou `null` : le premier. */
  view?: string | null;
}

export interface NavHistory {
  entries: readonly NavEntry[];
  index: number;
}

export const HISTORY_MAX = 50;

const playerKey = (id: RiotId | null) => (id ? `${id.gameName}#${id.tagLine}`.toLowerCase() : "");

const matchKey = (o: OpenMatch | null | undefined) => (o ? `${o.match.matchId}:${o.puuid}` : "");

const sameEntry = (a: NavEntry, b: NavEntry) =>
  a.tab === b.tab &&
  a.championId === b.championId &&
  (a.championRole ?? null) === (b.championRole ?? null) &&
  playerKey(a.friend) === playerKey(b.friend) &&
  matchKey(a.match) === matchKey(b.match) &&
  (a.opponentId ?? null) === (b.opponentId ?? null) &&
  (a.view ?? null) === (b.view ?? null);

export const start = (entry: NavEntry): NavHistory => ({ entries: [entry], index: 0 });
export const current = (h: NavHistory): NavEntry => h.entries[h.index]!;
export const canBack = (h: NavHistory): boolean => h.index > 0;
export const canForward = (h: NavHistory): boolean => h.index < h.entries.length - 1;
export const back = (h: NavHistory): NavHistory => (canBack(h) ? { ...h, index: h.index - 1 } : h);
export const forward = (h: NavHistory): NavHistory => (canForward(h) ? { ...h, index: h.index + 1 } : h);

/** Retient un réglage de l'écran affiché sans créer d'étape. */
export function replace(h: NavHistory, entry: NavEntry): NavHistory {
  if (sameEntry(current(h), entry)) return h;
  return { ...h, entries: h.entries.map((e, i) => (i === h.index ? entry : e)) };
}

/** Oublie les étapes d'un écran qui n'existe plus ; l'étape courante devient la précédente restante. */
export function drop(h: NavHistory, tab: Tab): NavHistory {
  if (!h.entries.some((e) => e.tab === tab)) return h;
  const entries: NavEntry[] = [];
  let index = 0;
  h.entries.forEach((e, i) => {
    const last = entries.at(-1);
    if (e.tab !== tab && !(last && sameEntry(last, e))) entries.push(e);
    if (i === h.index) index = Math.max(0, entries.length - 1);
  });
  return entries.length > 0 ? { entries, index } : start({ tab: "home", championId: null, friend: null });
}

/** Ajoute un écran (et oublie les « suivants ») ; sans effet s'il est déjà affiché. */
export function push(h: NavHistory, entry: NavEntry): NavHistory {
  if (sameEntry(current(h), entry)) return h;
  const entries = [...h.entries.slice(0, h.index + 1), entry].slice(-HISTORY_MAX);
  return { entries, index: entries.length - 1 };
}
