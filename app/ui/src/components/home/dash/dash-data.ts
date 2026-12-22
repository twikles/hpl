// Petites données du tableau de bord : LP d'une partie et illustrations.
import { splashUrl } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import type { LpPoint } from "../../../generated/LpPoint";
import type { MatchSummary } from "../../../generated/MatchSummary";
import { championImage, ladder } from "../../../profile-format";

const SOLO_QUEUE = 420;

/**
 * LP gagnés ou perdus sur une partie solo/duo, seulement quand ils sont certains :
 * un relevé avant le début, un après la fin, une seule partie entre les deux et le
 * même résultat. Sinon `null` (jamais d'estimation).
 */
export function lpDelta(match: MatchSummary, puuid: string, points: readonly LpPoint[]): number | null {
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || match.remake || match.queueId !== SOLO_QUEUE) return null;
  const end = match.gameCreation + match.durationS * 1000;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const before = sorted.filter((p) => p.at <= match.gameCreation).at(-1);
  const after = sorted.find((p) => p.at >= end);
  if (!before || !after) return null;
  const wins = after.wins - before.wins;
  const losses = after.losses - before.losses;
  if (wins !== (me.win ? 1 : 0) || losses !== (me.win ? 0 : 1)) return null;
  return ladder(after) - ladder(before);
}

/** Splash art d'un champion, déduite de son portrait Data Dragon ; `null` sans catalogue. */
export function splashOf(catalog: Catalog | null, id: number, key: string): string | null {
  const portrait = championImage(catalog, id, key);
  return portrait ? splashUrl({ championImage: portrait, championSplash: "" }) : null;
}
