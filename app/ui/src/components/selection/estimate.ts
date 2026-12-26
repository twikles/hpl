import type { DraftPick } from "../../generated/DraftPick";
import type { TierEntry } from "../../generated/TierEntry";

/** Sous ce seuil, un champion ne compte pas ; une équipe de moins de trois non plus. */
export const MIN_GAMES = 50;
export const MIN_CHAMPIONS = 3;

/** Ligne de tier list d'un emplacement : sa position si connue, sinon sa voie la plus jouée. */
export function entryOf(pick: DraftPick, entries: readonly TierEntry[]): TierEntry | undefined {
  const mine = entries.filter((e) => e.championId === pick.championId);
  return mine.find((e) => e.role === pick.role) ?? [...mine].sort((a, b) => b.games - a.games)[0];
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Winrate moyen des champions choisis (survols exclus), ou `null` faute d'échantillon. */
export function teamWinRate(picks: readonly DraftPick[], entries: readonly TierEntry[]): { winRate: number; champions: number } | null {
  const rates = picks
    .filter((p) => p.championId !== 0 && !p.hovering)
    .map((p) => entryOf(p, entries))
    .filter((e): e is TierEntry => e !== undefined && e.games >= MIN_GAMES)
    .map((e) => e.winRate);
  return rates.length < MIN_CHAMPIONS ? null : { winRate: mean(rates), champions: rates.length };
}
