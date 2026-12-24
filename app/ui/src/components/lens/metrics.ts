// Calculs de Lens, tous sur les parties déjà chargées : aucun appel de plus.
import type { Bracket } from "../../generated/Bracket";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PerformanceAxes } from "../../generated/PerformanceAxes";
import type { RankAverages } from "../../generated/RankAverages";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import { recentMatches } from "../profile/dashboard-format";
import { scoreOf } from "../profile/score-format";

/** En dessous de ce nombre de parties d'un côté, aucun écart n'est donné. */
export const MIN_SIDE = 5;
export const PERIODS = [10, 20, 30] as const;
/** Lens ouvert, l'historique se charge tout seul jusqu'à ce total, pas au-delà (quota Riot). */
export const FILL_MAX = 60;
export const FILL_PAGE = 20;
/** Files de la Faille de l'invocateur ; les autres modes fausseraient les moyennes d'un poste. */
const RIFT: readonly number[] = [400, 420, 430, 440, 480, 490, 700];

export interface LensGame {
  matchId: string;
  at: number;
  queueId: number;
  championId: number;
  championName: string;
  role: Role | null;
  win: boolean;
  durationS: number;
  kills: number;
  deaths: number;
  assists: number;
  teamKills: number;
  teamDamage: number;
  damage: number;
  taken: number | undefined;
  mitigated: number | undefined;
  cs: number;
  gold: number;
  objectiveDamage: number | undefined;
  turretDamage: number | undefined;
  turrets: number | undefined;
  dragons: number | undefined;
  barons: number | undefined;
  /** Les quatre chiffres de vision ; `null` sur un corps de partie qui ne les portait pas. */
  vision: { score: number; placed: number; control: number; destroyed: number } | null;
  timeDeadS: number | null;
  score: number | null;
  axes: PerformanceAxes | null;
}

/** Les parties du joueur sur la Faille, de la plus récente à la plus ancienne ; remakes écartés. */
export function lensGames(matches: readonly MatchSummary[], scores: readonly MatchScores[], puuid: string): LensGame[] {
  return recentMatches(matches.filter((m) => RIFT.includes(m.queueId)), puuid, Infinity).map((m) => {
    const p = m.participants.find((x) => x.puuid === puuid)!;
    const team = m.participants.filter((x) => x.teamId === p.teamId);
    // Sur un ancien corps de partie, les dix valent 0 : ce n'est pas « aucune vision ».
    const seen = m.participants.some((x) => x.visionScore > 0 || x.wardsPlaced > 0 || x.wardsKilled > 0 || x.controlWardsPlaced > 0);
    // Résumé d'avant les champs ajoutés (tous rendus à 0) : dans une vraie partie, quelqu'un subit des dégâts.
    const old = m.participants.every((x) => x.damageTaken === 0);
    const added = (v: number) => (old ? undefined : v);
    const score = scoreOf(scores, m.matchId, puuid);
    return {
      matchId: m.matchId,
      at: m.gameCreation,
      queueId: m.queueId,
      championId: p.championId,
      championName: p.championName,
      role: p.role,
      win: p.win,
      durationS: m.durationS,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      teamKills: team.reduce((s, x) => s + x.kills, 0),
      teamDamage: team.reduce((s, x) => s + x.damage, 0),
      damage: p.damage,
      taken: added(p.damageTaken),
      mitigated: added(p.damageMitigated),
      cs: p.cs,
      gold: p.gold,
      objectiveDamage: added(p.objectiveDamage),
      turretDamage: added(p.turretDamage),
      turrets: added(p.turretsDestroyed),
      dragons: added(p.dragons),
      barons: added(p.barons),
      vision: seen ? { score: p.visionScore, placed: p.wardsPlaced, control: p.controlWardsPlaced, destroyed: p.wardsKilled } : null,
      timeDeadS: p.extras?.timeDeadS ?? null,
      score: score?.points ?? null,
      axes: score?.axes ?? null,
    };
  });
}

/** Les `n` dernières parties et les `n` d'avant, sans recouvrement. */
export const windows = (games: readonly LensGame[], n: number) => ({ current: games.slice(0, n), previous: games.slice(n, 2 * n) });

/** Part d'une partie : `[numérateur, dénominateur]` ; `null` si la partie n'a pas la donnée. */
type Part = (g: LensGame) => readonly [number, number] | null;

const perGame = (f: (g: LensGame) => number | null | undefined): Part => (g) => {
  const v = f(g);
  return v == null ? null : [v, 1];
};
const perMin = (f: (g: LensGame) => number | undefined): Part => (g) => {
  const v = f(g);
  return v === undefined ? null : [v, g.durationS / 60];
};

export type Unit = "num" | "dec2" | "big" | "pct" | "score";

interface Metric {
  part: Part;
  unit: Unit;
  /** Moins = mieux ; `null` : ni mieux ni moins bien. */
  lower: boolean | null;
  /** Champ des moyennes de rang qui mesure la même chose. */
  rank?: keyof Pick<RankAverages, "kills" | "deaths" | "assists" | "csPerMin" | "goldPerMin" | "damagePerMin" | "damageTakenPerMin" | "visionPerMin">;
}

export const METRICS = {
  winRate: { part: perGame((g) => (g.win ? 1 : 0)), unit: "pct", lower: false },
  score: { part: perGame((g) => g.score), unit: "score", lower: false },
  kda: { part: (g) => [g.kills + g.assists, g.deaths], unit: "dec2", lower: false },
  kp: { part: (g) => [g.kills + g.assists, g.teamKills], unit: "pct", lower: false },
  kills: { part: perGame((g) => g.kills), unit: "num", lower: false, rank: "kills" },
  deaths: { part: perGame((g) => g.deaths), unit: "num", lower: true, rank: "deaths" },
  assists: { part: perGame((g) => g.assists), unit: "num", lower: false, rank: "assists" },
  dmgMin: { part: perMin((g) => g.damage), unit: "big", lower: false, rank: "damagePerMin" },
  dmgShare: { part: (g) => [g.damage, g.teamDamage], unit: "pct", lower: false },
  csMin: { part: perMin((g) => g.cs), unit: "num", lower: false, rank: "csPerMin" },
  goldMin: { part: perMin((g) => g.gold), unit: "big", lower: false, rank: "goldPerMin" },
  objMin: { part: perMin((g) => g.objectiveDamage), unit: "big", lower: false },
  turretMin: { part: perMin((g) => g.turretDamage), unit: "big", lower: false },
  turrets: { part: perGame((g) => g.turrets), unit: "num", lower: false },
  dragons: { part: perGame((g) => g.dragons), unit: "num", lower: false },
  barons: { part: perGame((g) => g.barons), unit: "dec2", lower: false },
  visionMin: { part: perMin((g) => g.vision?.score), unit: "dec2", lower: false, rank: "visionPerMin" },
  placed: { part: perGame((g) => g.vision?.placed), unit: "num", lower: false },
  control: { part: perGame((g) => g.vision?.control), unit: "num", lower: false },
  destroyed: { part: perGame((g) => g.vision?.destroyed), unit: "num", lower: false },
  timeDead: { part: perGame((g) => g.timeDeadS), unit: "big", lower: true },
  takenMin: { part: perMin((g) => g.taken), unit: "big", lower: null, rank: "damageTakenPerMin" },
  mitigatedMin: { part: perMin((g) => g.mitigated), unit: "big", lower: null },
} satisfies Record<string, Metric>;

export type MetricId = keyof typeof METRICS;

export const metric = (id: MetricId): Metric => METRICS[id];

/** Totaux des numérateurs sur totaux des dénominateurs, avec le nombre de parties qui ont la donnée. */
export function measure(id: MetricId, games: readonly LensGame[]): { value: number | null; games: number } {
  const parts = games.map(METRICS[id].part).filter((p): p is readonly [number, number] => p !== null);
  const top = parts.reduce((s, p) => s + p[0], 0);
  const bottom = parts.reduce((s, p) => s + p[1], 0);
  // Sans mort, le KDA se rapporte à une mort.
  const by = id === "kda" ? Math.max(1, bottom) : bottom;
  return { value: parts.length > 0 && by > 0 ? top / by : null, games: parts.length };
}

/** Erreur type d'un rapport de totaux : `r = num − R·dén`, `√(Σr²·n/(n−1)) / Σdén`. */
function standardError(id: MetricId, games: readonly LensGame[], value: number): number | null {
  const parts = games.map(METRICS[id].part).filter((p): p is readonly [number, number] => p !== null);
  const bottom = parts.reduce((s, p) => s + p[1], 0);
  const by = id === "kda" ? Math.max(1, bottom) : bottom;
  if (parts.length < 2 || by <= 0) return null;
  const squares = parts.reduce((s, [top, den]) => s + (top - value * den) ** 2, 0);
  return Math.sqrt((squares * parts.length) / (parts.length - 1)) / by;
}

export interface Comparison {
  now: number;
  base: number;
  gap: number;
  /** L'écart dépasse deux erreurs types : autre chose que la variation d'une partie à l'autre. */
  clear: boolean;
  /** Écart en nombre de fois ce seuil. */
  strength: number;
}

/** `base` : les parties d'avant, ou une moyenne de rang tenue pour fixe ; `null` sans donnée. */
export function compare(id: MetricId, games: readonly LensGame[], base: readonly LensGame[] | number): Comparison | null {
  const now = measure(id, games).value;
  const before = typeof base === "number" ? base : measure(id, base).value;
  if (now === null || before === null) return null;
  const own = standardError(id, games, now);
  const other = typeof base === "number" ? 0 : standardError(id, base, before);
  const gap = now - before;
  const limit = own === null || other === null ? Infinity : 2 * Math.hypot(own, other);
  // La marge absorbe les restes d'arrondi quand rien ne varie.
  const clear = Math.abs(gap) > limit + 1e-9;
  return { now, base: before, gap, clear, strength: clear ? Math.abs(gap) / limit : 0 };
}

/**
 * La phrase de tête choisit parmi une vingtaine de mesures : à deux erreurs types, l'une d'elles
 * ressort souvent par hasard. Elle en demande trois ; les lignes gardent leur seuil.
 */
export const headline = (c: Comparison) => c.clear && c.strength > 1.5;

/** Même table que `TierRange::for_own_tier` côté Rust : le palier du joueur et celui juste au-dessus. */
const RANGES: Record<string, { min: Bracket; max: Tier | null }> = {
  IRON: { min: "ALL", max: "SILVER" },
  BRONZE: { min: "ALL", max: "SILVER" },
  SILVER: { min: "SILVER", max: "GOLD" },
  GOLD: { min: "GOLD", max: "PLATINUM" },
  PLATINUM: { min: "PLATINUM", max: "EMERALD" },
  EMERALD: { min: "EMERALD", max: "DIAMOND" },
  DIAMOND: { min: "DIAMOND", max: null },
  MASTER: { min: "MASTER", max: null },
  GRANDMASTER: { min: "MASTER", max: null },
  CHALLENGER: { min: "MASTER", max: null },
};

export const rankRange = (tier: string) => RANGES[tier] ?? null;
