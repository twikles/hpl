// Mes parties contre chaque champion de ma voie, et ma note sur chaque duel.
// Tirées des historiques que l'application lit de toute façon : aucune demande
// en plus. Gardées sur le PC ; « Réinitialiser les données locales » les efface.
import type { MatchSummary } from "../../generated/MatchSummary";
import { facing, onRift } from "../postgame/moments";

/** Par partie : champion d'en face, victoire (1) ou défaite (0), date. */
type Games = Record<string, [foe: number, win: 0 | 1, at: number]>;
type Notes = Record<string, string>;

const NOTES = "hpl.duelNotes";
const MAX_GAMES = 2000;
/** Une ligne, lue d'un coup d'œil. */
export const DUEL_NOTE_MAX = 80;

const gamesKey = (puuid: string) => `hpl.duels.${puuid}`;

function read<T extends object>(key: string): T {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return (kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {}) as T;
  } catch {
    return {} as T;
  }
}

function write(key: string, value: object) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(key, err);
  }
}

/** Retient les duels de ces parties ; une partie déjà vue ne compte pas deux fois. */
export function recordDuels(puuid: string, matches: readonly MatchSummary[]) {
  const games = read<Games>(gamesKey(puuid));
  let fresh = false;
  for (const m of matches) {
    if (m.remake || !onRift(m.queueId) || games[m.matchId]) continue;
    const me = m.participants.findIndex((p) => p.puuid === puuid);
    const foe = me < 0 ? null : facing(m, me);
    if (foe === null) continue;
    games[m.matchId] = [m.participants[foe]!.championId, m.participants[me]!.win ? 1 : 0, m.gameCreation];
    fresh = true;
  }
  if (!fresh) return;
  const kept = Object.entries(games);
  if (kept.length > MAX_GAMES) kept.sort(([, a], [, b]) => b[2] - a[2]).length = MAX_GAMES;
  write(gamesKey(puuid), Object.fromEntries(kept));
}

export const forgetDuels = (puuid: string) => localStorage.removeItem(gamesKey(puuid));

/** Victoires et défaites contre ce champion ; `null` : aucune partie connue. */
export function duelRecord(puuid: string, foe: number): { wins: number; losses: number } | null {
  const played = Object.values(read<Games>(gamesKey(puuid))).filter(([id]) => id === foe);
  if (played.length === 0) return null;
  const wins = played.filter(([, win]) => win === 1).length;
  return { wins, losses: played.length - wins };
}

const pair = (mine: number, foe: number) => `${mine}:${foe}`;

export const readDuelNote = (mine: number, foe: number): string => {
  const note = read<Notes>(NOTES)[pair(mine, foe)];
  return typeof note === "string" ? note : "";
};

/** Une note vide s'efface. */
export function writeDuelNote(mine: number, foe: number, text: string) {
  const { [pair(mine, foe)]: _, ...others } = read<Notes>(NOTES);
  write(NOTES, text.trim() ? { ...others, [pair(mine, foe)]: text.slice(0, DUEL_NOTE_MAX) } : others);
}
