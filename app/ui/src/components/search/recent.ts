// Derniers joueurs consultés, gardés sur ce PC (rien n'est envoyé).
import type { RiotId } from "../../generated/RiotId";

export const RECENT_MAX = 5;
const KEY = "hpl.recentPlayers";

export const sameId = (a: RiotId, b: RiotId) =>
  a.gameName.toLowerCase() === b.gameName.toLowerCase() && a.tagLine.toLowerCase() === b.tagLine.toLowerCase();

const isId = (v: unknown): v is RiotId =>
  typeof (v as RiotId | null)?.gameName === "string" && typeof (v as RiotId).tagLine === "string";

export function readRecent(): RiotId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isId).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function addRecent({ gameName, tagLine }: RiotId): void {
  const id = { gameName, tagLine };
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...readRecent().filter((r) => !sameId(r, id))].slice(0, RECENT_MAX)));
  } catch {
    // Stockage indisponible : les recherches récentes sont facultatives.
  }
}

/** La dernière liste effacée, tant qu'elle n'a pas été remise. */
let forgotten: RiotId[] | null = null;
/** Émis quand la liste est remise : la recherche ouverte la relit. */
export const RECENT_EVENT = "hpl:recent";

export function clearRecent(): void {
  try {
    forgotten = readRecent();
    localStorage.removeItem(KEY);
  } catch {
    // Stockage indisponible : il n'y a alors rien à effacer.
  }
}

export const canUndoClear = () => forgotten !== null;

/** « Annuler » après un effacement : ce qui a été cherché depuis reste en tête. */
export function undoClear(): void {
  if (!forgotten) return;
  const since = readRecent();
  const list = [...since, ...forgotten.filter((old) => !since.some((id) => sameId(id, old)))];
  forgotten = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Stockage indisponible : il n'y avait rien à remettre.
  }
  window.dispatchEvent(new Event(RECENT_EVENT));
}
