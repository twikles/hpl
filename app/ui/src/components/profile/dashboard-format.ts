// Données du tableau de bord, calculées depuis l'historique déjà chargé : aucun appel de plus.
// Les fonctions ne bornent pas la fenêtre : passer `recentMatches(...)` (ou tout l'historique chargé).
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PerformanceAxes } from "../../generated/PerformanceAxes";
import type { Role } from "../../generated/Role";
import { scoreOf } from "./score-format";
import { MIN_GAMES, WINDOW } from "./tiles-format";

/** Parties jouées (remakes et parties sans le joueur écartés), de la plus récente à la plus ancienne. */
export function recentMatches(matches: readonly MatchSummary[], puuid: string, limit = WINDOW): MatchSummary[] {
  return matches
    .filter((m) => !m.remake && m.durationS > 0 && m.participants.some((p) => p.puuid === puuid))
    .sort((a, b) => b.gameCreation - a.gameCreation)
    .slice(0, limit);
}

/**
 * Les dernières parties sur lesquelles l'accueil et le profil calculent les mêmes chiffres :
 * la saison en cours si on la connaît, la file, les `WINDOW` premières, puis la voie.
 */
export function windowOf(matches: readonly MatchSummary[], puuid: string, { queues, role, seasonStart }: { queues: readonly number[] | null; role: Role | null; seasonStart?: number }) {
  const played = recentMatches(matches, puuid, Infinity).filter((m) => !seasonStart || m.gameCreation >= seasonStart);
  const all = queues === null ? played : played.filter((m) => queues.includes(m.queueId));
  const inQueue = all.slice(0, WINDOW);
  const last = inQueue.at(-1);
  return {
    inQueue,
    /** Jusqu'où on a regardé, toutes files. */
    scanned: last && all.length > WINDOW ? played.indexOf(last) + 1 : played.length,
    picked: role ? inQueue.filter((m) => m.participants.find((p) => p.puuid === puuid)?.role === role) : inQueue,
  };
}

function mine(matches: readonly MatchSummary[], puuid: string) {
  return recentMatches(matches, puuid, Infinity).map((m) => ({ m, p: m.participants.find((p) => p.puuid === puuid)! }));
}

export interface RoleResult {
  role: Role;
  games: number;
  wins: number;
  /** De 0 à 1 ; `null` sans partie à ce rôle. */
  winRate: number | null;
}

const ROLE_ORDER: readonly Role[] = ["top", "jungle", "mid", "adc", "support"];

/** Toujours les cinq rôles, de Top à Support ; les parties sans rôle (ARAM…) ne comptent pas. */
export function roleResults(matches: readonly MatchSummary[], puuid: string): RoleResult[] {
  const games = mine(matches, puuid);
  return ROLE_ORDER.map((role) => {
    const at = games.filter((g) => g.p.role === role);
    const wins = at.filter((g) => g.p.win).length;
    return { role, games: at.length, wins, winRate: at.length > 0 ? wins / at.length : null };
  });
}

export interface ChampionResult {
  championId: number;
  championName: string;
  games: number;
  wins: number;
  losses: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  /** (K + A) / D sur les totaux, D au moins 1. */
  kda: number;
}

/** Les trois champions les plus joués, puis les suivants (parties, puis victoires, puis nom). */
export function championResults(matches: readonly MatchSummary[], puuid: string): { top: ChampionResult[]; rest: ChampionResult[] } {
  const by = new Map<number, { name: string; games: number; wins: number; k: number; d: number; a: number }>();
  for (const { p } of mine(matches, puuid)) {
    const c = by.get(p.championId) ?? { name: p.championName, games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games += 1;
    c.wins += p.win ? 1 : 0;
    c.k += p.kills;
    c.d += p.deaths;
    c.a += p.assists;
    by.set(p.championId, c);
  }
  const all = [...by]
    .map(([championId, c]) => ({
      championId,
      championName: c.name,
      games: c.games,
      wins: c.wins,
      losses: c.games - c.wins,
      avgKills: c.k / c.games,
      avgDeaths: c.d / c.games,
      avgAssists: c.a / c.games,
      kda: (c.k + c.a) / Math.max(1, c.d),
    }))
    .sort((x, y) => y.games - x.games || y.wins - x.wins || x.championName.localeCompare(y.championName));
  return { top: all.slice(0, 3), rest: all.slice(3) };
}

export type MomentKind = "penta" | "quadra" | "triple" | "firstBlood";

export interface Moment {
  kind: MomentKind;
  /** Nombre de fois dans la partie (1 pour le premier sang). */
  count: number;
  matchId: string;
  /** Début de la partie, en ms depuis l'époque Unix. */
  at: number;
  queueId: number;
  championId: number;
  championName: string;
  kills: number;
  deaths: number;
  assists: number;
  win: boolean;
}

/**
 * Faits marquants, du plus récent au plus ancien. Par partie : le plus gros
 * multikill seulement (les compteurs Riot se cumulent : un penta compte aussi
 * un quadra et un triple), puis le premier sang.
 */
export function bestMoments(matches: readonly MatchSummary[], puuid: string): Moment[] {
  return mine(matches, puuid).flatMap(({ m, p }) => {
    const base = {
      matchId: m.matchId,
      at: m.gameCreation,
      queueId: m.queueId,
      championId: p.championId,
      championName: p.championName,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      win: p.win,
    };
    const multi = (
      [
        ["penta", p.pentaKills],
        ["quadra", p.quadraKills],
        ["triple", p.tripleKills],
      ] as const
    ).find(([, n]) => n > 0);
    const out: Moment[] = multi ? [{ kind: multi[0], count: multi[1], ...base }] : [];
    if (p.firstBlood) out.push({ kind: "firstBlood", count: 1, ...base });
    return out;
  });
}

export type Axis = keyof PerformanceAxes;

const AXES: readonly Axis[] = ["combat", "survival", "vision", "objectives", "farm"];

export interface StrongPoint {
  axis: Axis;
  /** Moyenne de l'axe, entière, sur 100. */
  value: number;
  /** Valeurs par partie, de la plus ancienne à la plus récente. */
  series: number[];
  /** Nombre de parties qui ont cet axe. */
  games: number;
}

/**
 * L'axe de note à la plus forte moyenne (à égalité : l'ordre de `AXES`). Un axe
 * sous `MIN_GAMES` valeurs ne compte pas ; `null` si aucun ne les a (ancien serveur).
 */
export function strongPoint(matches: readonly MatchSummary[], scores: readonly MatchScores[] | undefined, puuid: string): StrongPoint | null {
  const played = mine(matches, puuid)
    .map(({ m }) => scoreOf(scores, m.matchId, puuid)?.axes)
    .reverse();
  let best: { axis: Axis; mean: number; series: number[] } | null = null;
  for (const axis of AXES) {
    const series = played.map((a) => a?.[axis]).filter((v): v is number => typeof v === "number");
    if (series.length < MIN_GAMES) continue;
    const mean = series.reduce((s, v) => s + v, 0) / series.length;
    if (!best || mean > best.mean) best = { axis, mean, series };
  }
  return best && { axis: best.axis, value: Math.round(best.mean), series: best.series, games: best.series.length };
}
