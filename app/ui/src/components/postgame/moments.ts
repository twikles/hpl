// Les moments d'une partie, tirés de la chronologie par des règles simples : rien n'est deviné.
import type { KillEvent } from "../../generated/KillEvent";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { ObjectiveEvent } from "../../generated/ObjectiveEvent";
import type { TimelineEvents } from "../../generated/TimelineEvents";
import type { GameflowPhase } from "../../generated/GameflowPhase";
import { lead } from "../match/GoldCurves";

/** La Faille à cinq contre cinq entre joueurs (normales, classées, partie
 * rapide, Clash). Les autres files (ARAM, URF, Arena, contre l'ordinateur…)
 * gardent le détail ordinaire. */
const RIFT_QUEUES: readonly number[] = [400, 420, 430, 440, 480, 490, 700];
export const onRift = (queueId: number) => RIFT_QUEUES.includes(queueId);

/** Sélection, lancement, partie ou reconnexion : aucun conseil. */
export function inGame(phase: GameflowPhase | undefined): boolean {
  if (typeof phase === "object") return /^(GameStart|Reconnect)$/.test(phase.other);
  return phase === "champSelect" || phase === "inProgress";
}

export type Zone = "base" | "mid" | "top" | "bot" | "riverTop" | "riverBot" | "jungle";

/** Zone de la Faille d'après une position match-v5 (0 à ~14 800). */
export function zone(x: number, y: number): Zone {
  if (x + y < 5000 || x + y > 24600) return "base";
  if (Math.abs(x - y) < 1100) return "mid";
  if ((x < 2200 && y > 4000) || (y > 12600 && 11000 > x)) return "top";
  if ((y < 2200 && x > 4000) || (x > 12600 && 11000 > y)) return "bot";
  if (Math.abs(x + y - 14800) < 1300) return y > x ? "riverTop" : "riverBot";
  return "jungle";
}

export type MomentKind = "blindDeath" | "duelWon" | "fightWon" | "fightLost" | "objectiveLost" | "objectiveTaken";
export interface Pin {
  /** Place dans `participants`. */
  player: number;
  x: number;
  y: number;
  /** Au lieu de l'événement ; sinon position de la minute la plus proche. */
  exact: boolean;
}
export interface Moment {
  atMs: number;
  kind: MomentKind;
  good: boolean;
  x: number;
  y: number;
  pins: Pin[];
  /** Zone du joueur à la minute la plus proche ; `null` si inconnue. */
  myZone: Zone | null;
  killer?: number | null;
  victim?: number;
  /** Secondes depuis sa dernière balise ; `null` : aucune jusque-là. */
  sinceWardS?: number | null;
  ours?: number;
  theirs?: number;
  objective?: ObjectiveEvent["kind"];
  /** Loin de l'objectif, d'après sa position à la minute. */
  away?: boolean;
  /** Avance en or sur le vis-à-vis à la minute de l'événement. */
  goldAhead?: number | null;
}

const WARD_WINDOW_MS = 90_000;
/** Avant, personne n'a encore à poser de balise. */
export const FIRST_WARD_MS = 120_000;
const FIGHT_GAP_MS = 20_000;
const AROUND_MS = 30_000;
const APART_MS = 90_000;
const FAR = 4000;
const KEPT = 4;
/** Poids ajouté au mouvement d'or pour choisir les moments à garder. */
const WEIGHT: Record<MomentKind, number> = { fightWon: 1500, fightLost: 1500, blindDeath: 1000, duelWon: 900, objectiveLost: 800, objectiveTaken: 700 };

interface Ctx {
  match: MatchSummary;
  data: MatchTimeline;
  events: TimelineEvents;
  me: number;
  foe: number | null;
  team: number;
}

const minuteOf = (atMs: number) => Math.round(atMs / 60_000);

/** Position d'un joueur à la minute la plus proche ; `null` si la chronologie ne la donne pas. */
function standing({ events }: Ctx, player: number, atMs: number): [number, number] | null {
  const series = events.positions[player];
  const at = series?.[Math.min(minuteOf(atMs), series.length - 1)];
  return at && (at[0] > 0 || at[1] > 0) ? at : null;
}

/** Participants au lieu de l'événement, puis le joueur et son vis-à-vis à la minute près. */
function pins(ctx: Ctx, atMs: number, x: number, y: number, players: number[]): Pin[] {
  const there: Pin[] = [...new Set(players)].map((player) => ({ player, x, y, exact: true }));
  const others = [ctx.me, ctx.foe].flatMap((player): Pin[] => {
    if (player === null || players.includes(player)) return [];
    const at = standing(ctx, player, atMs);
    return at ? [{ player, x: at[0], y: at[1], exact: false }] : [];
  });
  return [...there, ...others];
}

function base(ctx: Ctx, kind: MomentKind, good: boolean, atMs: number, x: number, y: number, players: number[]): Moment {
  const mine = standing(ctx, ctx.me, atMs);
  return { atMs, kind, good, x, y, pins: pins(ctx, atMs, x, y, players), myZone: mine && zone(...mine) };
}

const inKill = (k: KillEvent) => [k.victim, ...(k.killer === null ? [] : [k.killer]), ...k.assists];
const ally = (ctx: Ctx, player: number) => ctx.match.participants[player]?.teamId === ctx.team;

function blindDeaths(ctx: Ctx): Moment[] {
  const wards = ctx.events.wards[ctx.me];
  if (!wards) return [];
  return ctx.events.kills.flatMap((k) => {
    if (k.victim !== ctx.me || k.atMs < FIRST_WARD_MS) return [];
    const last = wards.filter((w) => k.atMs >= w).reduce((n, w) => Math.max(n, w), -1);
    if (last >= 0 && WARD_WINDOW_MS >= k.atMs - last) return [];
    const players = [ctx.me, ...inKill(k).filter((p) => p !== ctx.me)];
    return [{ ...base(ctx, "blindDeath", false, k.atMs, k.x, k.y, players), killer: k.killer, sinceWardS: last < 0 ? null : Math.round((k.atMs - last) / 1000) }];
  });
}

function duels(ctx: Ctx): Moment[] {
  return ctx.events.kills.flatMap((k) => {
    if (k.killer !== ctx.me || k.assists.length > 0 || k.victim !== ctx.foe) return [];
    // L'image d'avant : la suivante compte déjà l'or de l'élimination.
    const m = Math.floor(k.atMs / 60_000);
    const [mine, theirs] = [ctx.data.gold?.[ctx.me]?.[m], ctx.data.gold?.[k.victim]?.[m]];
    const goldAhead = mine === undefined || theirs === undefined ? null : mine - theirs;
    return [{ ...base(ctx, "duelWon", true, k.atMs, k.x, k.y, [ctx.me, k.victim]), victim: k.victim, goldAhead }];
  });
}

function fights(ctx: Ctx): Moment[] {
  const groups: KillEvent[][] = [];
  for (const k of [...ctx.events.kills].sort((a, b) => a.atMs - b.atMs)) {
    const last = groups.at(-1);
    if (last && FIGHT_GAP_MS >= k.atMs - last.at(-1)!.atMs) last.push(k);
    else groups.push([k]);
  }
  return groups.flatMap((g) => {
    const ours = g.filter((k) => !ally(ctx, k.victim)).length;
    const theirs = g.length - ours;
    const players = g.flatMap(inKill);
    if (g.length < 3 || 2 > Math.abs(ours - theirs) || !players.includes(ctx.me)) return [];
    const won = ours > theirs;
    const first = g[0]!;
    return [{ ...base(ctx, won ? "fightWon" : "fightLost", won, first.atMs, first.x, first.y, players), ours, theirs }];
  });
}

function objectives(ctx: Ctx): Moment[] {
  return ctx.events.objectives.flatMap((o) => {
    if (o.kind === "grubs") return [];
    if (o.teamId === ctx.team) {
      if (!o.players.includes(ctx.me)) return [];
      return [{ ...base(ctx, "objectiveTaken", true, o.atMs, o.x, o.y, o.players), objective: o.kind }];
    }
    // Un combat autour de l'objectif est déjà raconté comme un combat.
    const busy = ctx.events.kills.some((k) => AROUND_MS >= Math.abs(k.atMs - o.atMs) && inKill(k).includes(ctx.me));
    if (busy) return [];
    const mine = standing(ctx, ctx.me, o.atMs);
    const away = mine !== null && Math.hypot(mine[0] - o.x, mine[1] - o.y) > FAR;
    return [{ ...base(ctx, "objectiveLost", false, o.atMs, o.x, o.y, o.players), objective: o.kind, away }];
  });
}

/**
 * Quatre moments au plus, dans l'ordre du temps. `null` : la chronologie ne porte pas
 * d'événements (gardée avant leur ajout), ou la partie n'a pas de voies.
 */
export function moments(match: MatchSummary, data: MatchTimeline, puuid: string): Moment[] | null {
  const events = data.events;
  const me = match.participants.findIndex((p) => p.puuid === puuid);
  if (!events || me < 0 || match.remake || !onRift(match.queueId)) return null;
  const self = match.participants[me]!;
  const rivals = match.participants.flatMap((p, i) => (self.role && p.role === self.role && p.teamId !== self.teamId ? [i] : []));
  const ctx: Ctx = { match, data, events, me, foe: rivals.length === 1 ? rivals[0]! : null, team: self.teamId };

  const gold = data.gold?.length === match.participants.length ? lead(data.gold, match.participants.map((p) => p.teamId === ctx.team)) : [];
  const at = (m: number) => gold[Math.max(0, Math.min(m, gold.length - 1))] ?? 0;
  const score = (m: Moment) => WEIGHT[m.kind] + Math.abs(at(minuteOf(m.atMs) + 1) - at(minuteOf(m.atMs) - 1));

  const all = [fights, blindDeaths, duels, objectives].flatMap((rule) => rule(ctx)).sort((a, b) => score(b) - score(a));
  const kept: Moment[] = [];
  const keep = (m: Moment | undefined) => {
    if (m && KEPT > kept.length && !kept.some((k) => APART_MS > Math.abs(k.atMs - m.atMs))) kept.push(m);
  };
  // Le meilleur et le pire d'abord : une partie a presque toujours les deux.
  keep(all.find((m) => m.good));
  keep(all.find((m) => !m.good));
  all.forEach(keep);
  return kept.sort((a, b) => a.atMs - b.atMs);
}

/** Le vis-à-vis : même rôle, en face. */
export function facing(match: MatchSummary, player: number): number | null {
  const mine = match.participants[player]!;
  if (!mine.role) return null;
  const i = match.participants.findIndex((p) => p.teamId !== mine.teamId && p.role === mine.role);
  return i >= 0 ? i : null;
}
