import type { BuildOption } from "../../generated/BuildOption";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { Rated } from "../../generated/Rated";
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
export const sameItems = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id) => b.includes(id));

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

/** Parties qu'il faut à un rang, après un core, pour parler de ce core seul (comme `items_after` du cœur). */
const MIN_AFTER_CORE = 30;
/** Rangs qui suivent le core : 4e, 5e et 6e objets, dans `itemSlots`. */
const NEXT = [3, 4, 5] as const;
export interface NextRank {
  slot: (typeof NEXT)[number];
  /** Parties arrivées à ce rang : la part d'un objet s'y rapporte. */
  games: number;
  /** Comptés après ce core seul ; sinon sur toutes les parties du champion. */
  own: boolean;
  items: Rated<number>[];
  /** L'objet à prendre à ce rang : le plus joué qui n'est pas déjà celui d'un rang d'avant, comme l'overlay. */
  main?: number;
}

/**
 * Objets achetés après `core`, rang par rang, les plus joués d'abord : dans les parties
 * passées par ce core, ou celles du champion entier (sans les objets du core) s'il y en a trop peu.
 */
export function nextRanks(details: ChampionDetails | null, core: readonly number[], boots?: number): NextRank[] {
  if (!details) return [];
  const after = details.afterCore?.find((a) => sameItems(a.core, core));
  const mains: number[] = [];
  const picked = (rank: NextRank): NextRank => {
    const main = rank.items.find((r) => !mains.includes(r.value))?.value;
    if (main !== undefined) mains.push(main);
    return { ...rank, main };
  };
  return NEXT.map((slot) => {
    const rank = after?.ranks[slot - core.length];
    const items = rank && rank.games >= MIN_AFTER_CORE ? enough(rank.items, rank.games) : [];
    if (rank && items.length > 0) return picked({ slot, games: rank.games, own: true, items });
    const games = slotGames(details, slot);
    return picked({ slot, games, own: false, items: enough(details.itemSlots[slot] ?? [], games).filter((r) => r.value !== boots && !core.includes(r.value)) });
  });
}

/** Parties arrivées à un rang ; un ancien serveur ne donne que les objets listés. */
export const slotGames = (details: ChampionDetails, slot: number): number =>
  details.slotGames?.[slot] ?? (details.itemSlots[slot] ?? []).reduce((sum, r) => sum + r.games, 0);
