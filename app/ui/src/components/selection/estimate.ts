import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { DraftPick } from "../../generated/DraftPick";
import type { RankAverages } from "../../generated/RankAverages";
import type { TierEntry } from "../../generated/TierEntry";

/** Sous ces seuils, un champion ne compte pas ; une équipe de moins de trois non plus. */
export const MIN_GAMES = 50;
export const MIN_BUCKET = 30;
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

export interface Axes {
  early: number;
  mid: number;
  late: number;
  dealt: number;
  taken: number;
}

/** Profil d'un champion : winrate selon la durée de la partie et dégâts par minute. */
export function championAxes(details: ChampionDetails, averages: RankAverages): Axes | null {
  if (averages.lowData || averages.games < MIN_GAMES) return null;
  const between = (from: number, to: number) => {
    const points = details.byDuration.filter((p) => p.fromMin >= from && p.fromMin < to);
    const games = points.reduce((n, p) => n + p.games, 0);
    return games < MIN_BUCKET ? null : points.reduce((n, p) => n + p.winRate * p.games, 0) / games;
  };
  const early = between(0, 25);
  const mid = between(25, 35);
  const late = between(35, Infinity);
  if (early === null || mid === null || late === null) return null;
  return { early, mid, late, dealt: averages.damagePerMin, taken: averages.damageTakenPerMin };
}

export function teamRadar(champions: readonly (Axes | null)[]): Axes | null {
  const known = champions.filter((c): c is Axes => c !== null);
  if (known.length < MIN_CHAMPIONS) return null;
  const of = (key: keyof Axes) => mean(known.map((c) => c[key]));
  return { early: of("early"), mid: of("mid"), late: of("late"), dealt: of("dealt"), taken: of("taken") };
}
