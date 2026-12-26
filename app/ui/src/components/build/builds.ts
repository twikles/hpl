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

/** Objets montrés après le core. */
const LATE = 3;
export interface LateItem {
  id: number;
  games: number;
  winRate: number;
}

/**
 * Objets au choix après le core : les plus achetés en 4e ou 5e, chacun une seule fois,
 * sans ceux déjà pris ni les échantillons trop petits.
 */
export function lateItems(details: ChampionDetails | null, taken: readonly number[]): LateItem[] {
  const seen = new Map<number, LateItem>();
  for (const slot of [3, 4])
    for (const { value, games, winRate } of enough(details?.itemSlots[slot] ?? [], details?.games ?? 0)) {
      if (taken.includes(value)) continue;
      const known = seen.get(value);
      const total = games + (known?.games ?? 0);
      seen.set(value, { id: value, games: total, winRate: (winRate * games + (known ? known.winRate * known.games : 0)) / total });
    }
  return [...seen.values()].sort((a, b) => b.games - a.games).slice(0, LATE);
}
