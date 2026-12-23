// Duel contre le vis-à-vis de même rôle : écarts, verdict, puis ce qui ressort de la partie du joueur.
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { RankAverages } from "../../generated/RankAverages";
import type { Role } from "../../generated/Role";
import { hasExtended } from "./match-data";

const ROLES: readonly Role[] = ["top", "jungle", "mid", "adc", "support"];
/** ARAM et variantes : une seule voie, pas de vis-à-vis. */
const NO_LANES: readonly number[] = [450, 720, 2400];
const hasLanes = (m: MatchSummary) => !m.remake && !NO_LANES.includes(m.queueId);

/** Places du joueur de ce côté et de son vis-à-vis dans `role` ; `null` sans un de chaque. */
function pair(match: MatchSummary, puuid: string, role: Role): [number, number] | null {
  const team = match.participants.find((p) => p.puuid === puuid)?.teamId;
  const at = (side: boolean) => match.participants.flatMap((p, i) => (p.role === role && (p.teamId === team) === side ? [i] : []));
  const [mine, foe] = [at(true), at(false)];
  return team !== undefined && mine.length === 1 && foe.length === 1 ? [mine[0]!, foe[0]!] : null;
}

export function duelRoles(match: MatchSummary, puuid: string): Role[] {
  return hasLanes(match) ? ROLES.filter((r) => pair(match, puuid, r)) : [];
}

export type GapId = "gold" | "cs" | "xp" | "damage" | "vision";
export interface GapRow {
  id: GapId;
  at10: number | null;
  at15: number | null;
  end: number | null;
  /** Écart minute par minute ; `null` si la chronologie ne le porte pas. */
  curve: number[] | null;
}

/** Écarts (le joueur de ton équipe moins son vis-à-vis) à 10 min, 15 min et à la fin. */
export function duelGaps(match: MatchSummary, data: MatchTimeline | null, puuid: string, role: Role) {
  const found = pair(match, puuid, role);
  if (!found || !hasLanes(match)) return null;
  const [mine, foe] = found;
  const a = match.participants[mine]!;
  const b = match.participants[foe]!;
  const rows: GapRow[] = (["gold", "cs", "xp", "damage", "vision"] as const).map((id) => {
    if (id === "vision") {
      const end = hasExtended(a) && hasExtended(b) ? a.visionScore - b.visionScore : null;
      return { id, at10: null, at15: null, end, curve: null };
    }
    const series = data?.[id];
    const x = series?.length === match.participants.length ? series[mine] : undefined;
    const y = x && series![foe];
    const curve = x && y && Math.min(x.length, y.length) > 1 ? x.slice(0, y.length).map((v, m) => v - y[m]!) : null;
    // La dernière image est celle de la fin : une minute pleine n'existe que si la partie l'a dépassée.
    const at = (m: number) => (curve && m < curve.length - 1 ? curve[m]! : null);
    // À la fin, le bilan de Riot fait foi ; l'expérience n'est que dans la chronologie.
    const end = id === "xp" ? (curve ? curve[curve.length - 1]! : null) : a[id] - b[id];
    return { id, at10: at(10), at15: at(15), end, curve };
  });
  return { mine, foe, rows };
}

export type Verdict =
  | "won"
  | "wonThenBehind"
  | "lost"
  | "lostThenAhead"
  | "evenThenAhead"
  | "evenThenBehind"
  | "close"
  | "endAhead"
  | "endBehind";

/** Écart d'or à partir duquel une voie, puis la fin de partie, penchent d'un côté. */
const LANE_GOLD = 500;
const END_GOLD = 1000;

/** `lane` : écart d'or à 15 min (ou 10) ; `null` si la chronologie ne le donne pas. */
export function laneVerdict(lane: number | null, end: number): Verdict {
  const known = lane !== null;
  if (known && lane >= LANE_GOLD) return end >= 0 ? "won" : "wonThenBehind";
  if (known && -lane >= LANE_GOLD) return -end >= 0 ? "lost" : "lostThenAhead";
  if (end >= END_GOLD) return known ? "evenThenAhead" : "endAhead";
  if (-end >= END_GOLD) return known ? "evenThenBehind" : "endBehind";
  return "close";
}

export type PointId = "cs" | "gold" | "damage" | "vision" | "deaths";
export interface Point {
  id: PointId;
  mine: number;
  foe: number | null;
  average: number | null;
  /** Avance relative sur les références (négative : retard). */
  edge: number;
}

/** En deçà, la partie est trop courte pour juger. */
const MIN_DURATION_S = 600;
/** Il faut dépasser d'autant toutes les références. */
const CLEAR = 0.15;
const KEPT = 2;
/** Plancher du dénominateur : une référence minuscule ne gonfle pas l'écart. */
const FLOOR: Record<PointId, number> = { cs: 1, gold: 100, damage: 100, vision: 0.2, deaths: 1 };
/** Morts : au moins autant d'écart, en plus du pourcentage. */
const DEATHS_APART = 2;

/** Points forts et faibles du joueur, face au vis-à-vis et à la moyenne du champion. */
export function strengths(match: MatchSummary, puuid: string, averages: RankAverages | null) {
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || !hasLanes(match) || match.durationS < MIN_DURATION_S) return null;
  const found = me.role && pair(match, puuid, me.role);
  const foe = found ? match.participants[found[1]]! : null;
  const usable = averages && !averages.lowData && averages.games > 0 && averages.championId === me.championId && averages.role === me.role ? averages : null;
  const minutes = match.durationS / 60;
  const of = (id: PointId, p: MatchParticipant): number | null => {
    if (id === "deaths") return p.deaths;
    if (id === "vision") return hasExtended(p) ? p.visionScore / minutes : null;
    return p[id] / minutes;
  };
  const usual = (id: PointId): number | null => {
    if (!usable) return null;
    // La moyenne des morts est ramenée à la durée de cette partie.
    if (id === "deaths") return usable.durationS > 0 ? (usable.deaths / usable.durationS) * match.durationS : null;
    return { cs: usable.csPerMin, gold: usable.goldPerMin, damage: usable.damagePerMin, vision: usable.visionPerMin }[id];
  };
  const points = (["cs", "gold", "damage", "vision", "deaths"] as const).flatMap((id): Point[] => {
    const mine = of(id, me);
    if (mine === null) return [];
    const theirs = foe ? of(id, foe) : null;
    const average = usual(id);
    const refs = [theirs, average].filter((v) => v !== null);
    if (refs.length === 0) return [];
    const sign = id === "deaths" ? -1 : 1;
    const edges = refs.map((r) => (sign * (mine - r)) / Math.max(r, FLOOR[id]));
    const apart = id !== "deaths" || refs.every((r) => Math.abs(mine - r) >= DEATHS_APART);
    const clear = apart && (edges.every((e) => e >= CLEAR) || edges.every((e) => e <= -CLEAR));
    return clear ? [{ id, mine, foe: theirs, average, edge: edges.reduce((n, e) => n + e, 0) / edges.length }] : [];
  });
  const side = (up: boolean) => points.filter((p) => p.edge > 0 === up).sort((x, y) => Math.abs(y.edge) - Math.abs(x.edge)).slice(0, KEPT);
  return { strong: side(true), weak: side(false) };
}
