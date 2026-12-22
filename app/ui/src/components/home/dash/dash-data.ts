// Petites données du tableau de bord : LP d'une partie et illustrations.
import { splashUrl } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import type { LpPoint } from "../../../generated/LpPoint";
import type { MatchSummary } from "../../../generated/MatchSummary";
import { championImage, ladder } from "../../../profile-format";

const SOLO_QUEUE = 420;
/** Un relevé plus loin de la partie peut cacher un dodge ou une perte d'inactivité. */
const SNAPSHOT_GAP_MS = 3_600_000;
/** Gain ou perte maximale plausible pour une seule partie. */
const MAX_SWING = 50;

/**
 * LP gagnés ou perdus sur une partie solo/duo, seulement quand ils sont certains :
 * un relevé proche avant le début, un proche après la fin, une seule partie entre
 * les deux, le même résultat et un écart de signe et de taille plausibles.
 * Sinon `null` (jamais d'estimation).
 */
export function lpDelta(match: MatchSummary, puuid: string, points: readonly LpPoint[]): number | null {
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || match.remake || match.queueId !== SOLO_QUEUE) return null;
  const end = match.gameCreation + match.durationS * 1000;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const before = sorted.filter((p) => p.at <= match.gameCreation).at(-1);
  const after = sorted.find((p) => p.at >= end);
  if (!before || !after) return null;
  if (match.gameCreation - before.at > SNAPSHOT_GAP_MS || after.at - end > SNAPSHOT_GAP_MS) return null;
  const wins = after.wins - before.wins;
  const losses = after.losses - before.losses;
  if (wins !== (me.win ? 1 : 0) || losses !== (me.win ? 0 : 1)) return null;
  const delta = ladder(after) - ladder(before);
  const coherent = me.win ? delta > 0 : delta < 0;
  return coherent && Math.abs(delta) <= MAX_SWING ? delta : null;
}

/** Sigle de la région d'un compte (« euw1 » → « EUW ») ; `null` quand elle est inconnue. */
export const regionLabel = (region: string | undefined): string | null => region?.replace(/\d+$/, "").toUpperCase() || null;

/** Splash art d'un champion, déduite de son portrait Data Dragon ; `null` sans catalogue. */
export function splashOf(catalog: Catalog | null, id: number, key: string): string | null {
  const portrait = championImage(catalog, id, key);
  return portrait ? splashUrl({ championImage: portrait, championSplash: "" }) : null;
}

/** Année de la saison importée, d'après son début ; `null` tant qu'il est inconnu. */
export function seasonYear(start: number | undefined): number | null {
  return start ? new Date(start).getFullYear() : null;
}

/** Parties de la saison commencée à `start` (ms) ; début inconnu : toutes. */
export const inSeason = <M extends { gameCreation: number }>(matches: M[], start: number | undefined): M[] =>
  start ? matches.filter((m) => m.gameCreation >= start) : matches;
