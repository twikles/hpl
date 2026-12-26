import type { BuildOption } from "../../generated/BuildOption";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { enough } from "../champion/enough";

/** Les builds joués, dans l'ordre du serveur ; un serveur d'avant les builds n'en donne qu'un. */
export const buildsOf = (stats: ChampionStats): BuildOption[] =>
  stats.builds?.length ? stats.builds : [{ runes: stats.runes.value, core: stats.coreItems.value, games: stats.coreItems.games, winRate: stats.coreItems.winRate }];

/** Les stats avec le build choisi ; le premier est déjà `runes` et `coreItems`. */
export function withBuild(stats: ChampionStats, index: number): ChampionStats {
  const build = index > 0 ? stats.builds?.[index] : undefined;
  if (!build) return stats;
  const { games, winRate } = build;
  return { ...stats, runes: { value: build.runes, games, winRate }, coreItems: { value: build.core, games, winRate }, coreTimingsMin: [] };
}

/** Les trois objets sont les mêmes, quel que soit l'ordre d'achat. */
const sameItems = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Suites montrées ensemble. */
const SUITES = 3;
export interface Suite {
  core: number[];
  games: number;
  winRate: number;
  /** Part des parties du champion ; contre l'adversaire, des parties contre lui. */
  share: number;
  /** Jouée contre l'adversaire. */
  duel: boolean;
}

/**
 * Les suites d'objets les plus jouées, celle qui s'importe (`coreItems`) d'abord.
 * Sans ses chiffres (0 partie), une suite se montre sans taux. Vide chez un serveur sans suites.
 */
export function suitesOf(stats: ChampionStats): Suite[] {
  const variants = stats.coreVariants ?? [];
  const own = stats.coreItems.value;
  if (variants.length === 0 || own.length === 0) return [];
  const kept = [variants.find((v) => sameItems(v.value, own)) ?? { value: own, games: 0, winRate: 0 }];
  for (const v of variants) if (!kept.some((k) => sameItems(k.value, v.value))) kept.push(v);
  return kept.slice(0, SUITES).map(({ value, games, winRate }, i) => {
    const duel = i === 0 && !!stats.versus;
    const of = duel ? stats.versus!.games : stats.games;
    return { core: i === 0 ? own : value, games, winRate, share: of > 0 ? games / of : 0, duel };
  });
}

/** Le build contre l'adversaire, suivi des suites habituelles : comme le cœur les donne en Sélection. */
export function withUsualSuites(duel: ChampionStats, usual: ChampionStats): ChampionStats {
  const own = duel.coreItems.value;
  if (own.length === 0) return duel;
  const first = duel.coreVariants?.find((v) => sameItems(v.value, own)) ?? { value: own, games: 0, winRate: 0 };
  return { ...duel, coreVariants: [first, ...(usual.coreVariants ?? []).filter((v) => !sameItems(v.value, own))].slice(0, SUITES) };
}

/** Objets montrés après le core. */
const LATE = 3;
export interface LateItem {
  id: number;
  games: number;
  winRate: number;
}

/**
 * Objets au choix après le core : les plus achetés en 4e ou 5e, chacun une seule fois,
 * sans ceux déjà pris ni les échantillons trop petits. La part se mesure sur les parties
 * arrivées à ce rang : peu durent assez, rapportée à toutes elle écartait presque tout.
 */
export function lateItems(details: ChampionDetails | null, taken: readonly number[]): LateItem[] {
  const seen = new Map<number, LateItem>();
  for (const slot of [3, 4]) {
    const bought = details?.itemSlots[slot] ?? [];
    for (const { value, games, winRate } of enough(bought, bought.reduce((sum, r) => sum + r.games, 0))) {
      if (taken.includes(value)) continue;
      const known = seen.get(value);
      const total = games + (known?.games ?? 0);
      seen.set(value, { id: value, games: total, winRate: (winRate * games + (known ? known.winRate * known.games : 0)) / total });
    }
  }
  return [...seen.values()].sort((a, b) => b.games - a.games).slice(0, LATE);
}
