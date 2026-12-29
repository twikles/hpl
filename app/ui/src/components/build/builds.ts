import type { Bridge } from "../../bridge";
import type { BuildOption } from "../../generated/BuildOption";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { Matchup } from "../../generated/Matchup";
import type { Rated } from "../../generated/Rated";
import type { Role } from "../../generated/Role";
import { count } from "../../format";
import { t } from "../../i18n";
import { enough } from "../champion/enough";

/** « 312 parties », au singulier pour une seule. */
export const gamesText = (games: number) => t(games === 1 ? "recentChamps.one" : "champpage.games", { n: count(games) });

/** Rangs comptés pour les builds de la Sélection, d'« En cours » et de l'overlay : Émeraude et plus, comme le cœur (`builds.rs`). */
export const BUILD_RANKS = "EMERALD";
/** Là où {@link BUILD_RANKS} n'a pas assez de parties : tous. */
export const EVERY_RANK = "ALL";

type Source = Pick<Bridge, "getChampionStats" | "getChampionDetails" | "getChampionMatchups">;

/** Le build habituel ; à tous les rangs quand il manque de parties. */
export async function usualStats(bridge: Source, championId: number, role: Role | null): Promise<ChampionStats> {
  const found = await bridge.getChampionStats(championId, role, BUILD_RANKS, null).catch((err: unknown) => {
    if (err !== "not_found") throw err;
    return null;
  });
  if (found && !found.lowData) return found;
  try {
    const wide = await bridge.getChampionStats(championId, role, EVERY_RANK, null);
    return found && wide.games <= found.games ? found : wide;
  } catch (err) {
    if (found) return found;
    throw err;
  }
}

/** Le build contre `opponentId` ; `null` quand aucun rang n'en a assez de parties. */
export async function duelStats(bridge: Source, usual: ChampionStats, opponentId: number): Promise<ChampionStats | null> {
  const ask = (tier: string) => bridge.getChampionStats(usual.championId, usual.role, tier, null, opponentId);
  const found = await ask(BUILD_RANKS);
  if (found.versus) return found;
  const wide = await ask(EVERY_RANK);
  if (!wide.versus) return null;
  const { games, winRate, bracket, bracketMax } = usual;
  return { ...wide, games, winRate, bracket, bracketMax, versus: { ...wide.versus, allRanks: true } };
}

/** Mon taux contre `opponentId`, aux mêmes rangs puis à tous. */
export async function duelRate(bridge: Source, championId: number, role: Role, opponentId: number): Promise<Matchup | null> {
  for (const tier of [BUILD_RANKS, EVERY_RANK]) {
    const { matchups } = await bridge.getChampionMatchups(championId, role, tier, null);
    const found = matchups.find((m) => m.opponentId === opponentId);
    if (found) return found;
  }
  return null;
}

/** Les tableaux d'un champion, et les mêmes à tous les rangs pour ce qui manque de parties. */
export interface BuildDetails {
  details: ChampionDetails | null;
  wide: ChampionDetails | null;
}
export async function buildDetails(bridge: Source, championId: number, role: Role | null): Promise<BuildDetails> {
  const ask = (tier: string) => bridge.getChampionDetails(championId, role, tier, null);
  const [found, wide] = await Promise.allSettled([ask(BUILD_RANKS), ask(EVERY_RANK)]);
  if (found.status === "rejected" && (wide.status === "rejected" || found.reason !== "not_found")) throw found.reason;
  return { details: found.status === "fulfilled" ? found.value : null, wide: wide.status === "fulfilled" ? wide.value : null };
}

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

/** La page du build, puis les autres les plus jouées, 3 au plus (comme le cœur). */
export function pagesOf(stats: ChampionStats): ChampionStats["runes"][] {
  const pages = [stats.runes];
  const same = (a: ChampionStats["runes"], b: ChampionStats["runes"]) => JSON.stringify(a.value) === JSON.stringify(b.value);
  for (const page of stats.runeVariants ?? []) if (pages.length < 3 && !pages.some((kept) => same(kept, page))) pages.push(page);
  return pages;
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
  /** Comptés à tous les rangs, faute de parties dans ceux d'habitude. */
  wide?: boolean;
  items: Rated<number>[];
}

/**
 * Objets achetés après `core`, rang par rang, les plus joués d'abord : dans les parties
 * passées par ce core, ou celles du champion entier (sans les objets du core) s'il y en a trop peu.
 * Le premier est celui de l'overlay ; pris à un rang, il ne revient pas aux suivants.
 */
export function nextRanks(details: ChampionDetails | null, core: readonly number[], boots?: number, wide: ChampionDetails | null = null): NextRank[] {
  if (!details && !wide) return [];
  const taken: number[] = [];
  const free = (items: Rated<number>[]) => items.filter((r) => !taken.includes(r.value));
  const picked = (rank: NextRank): NextRank => {
    if (rank.items[0]) taken.push(rank.items[0].value);
    return rank;
  };
  const at = (details: ChampionDetails, slot: (typeof NEXT)[number]): NextRank => {
    const after = details.afterCore?.find((a) => sameItems(a.core, core));
    const rank = after?.ranks[slot - core.length];
    const items = rank && rank.games >= MIN_AFTER_CORE ? free(enough(rank.items, rank.games)) : [];
    if (rank && items.length > 0) return { slot, games: rank.games, own: true, items };
    const games = slotGames(details, slot);
    return { slot, games, own: false, items: free(enough(details.itemSlots[slot] ?? [], games)).filter((r) => r.value !== boots && !core.includes(r.value)) };
  };
  // Rang par rang : un 5e objet sans assez de parties ne prive que lui.
  return NEXT.map((slot) => {
    const found = details && at(details, slot);
    if (found?.items.length || !wide) return picked(found!);
    return picked({ ...at(wide, slot), wide: true });
  });
}

/** Parties arrivées à un rang ; un ancien serveur ne donne que les objets listés. */
export const slotGames = (details: ChampionDetails, slot: number): number =>
  details.slotGames?.[slot] ?? (details.itemSlots[slot] ?? []).reduce((sum, r) => sum + r.games, 0);
