// Conseils d'après-partie, par calculs simples sur la chronologie : sans chiffre qui le montre, pas de conseil.
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t, type TKey } from "../../i18n";
import { duration, thousands } from "../../profile-format";
import { lead } from "../match/GoldCurves";
import { facing, zone, type Moment } from "./moments";
import { MINUTE, minuteAt } from "./replay";

export interface Game {
  match: MatchSummary;
  data: MatchTimeline;
  /** Place du joueur dans `participants`. */
  me: number;
  name: (player: number) => string;
}

/** Fenêtre pour « juste après », et pour une balise « récente ». */
const AFTER_MS = 90_000;
const WARD_MS = 90_000;
/** Distance, en unités de la Faille, au-delà de laquelle un allié n'est pas au combat. */
const FAR = 4000;

const minute = (atMs: number) => Math.floor(atMs / MINUTE);
const inZone = (x: number, y: number) => t(`postgame.in.${zone(x, y)}` as TKey);
const objectiveName = (kind: string) => t(`postgame.objective.${kind}` as TKey);
const teamOf = (g: Game) => g.match.participants[g.me]!.teamId;
const teamGold = (g: Game) => (g.data.gold?.length === g.match.participants.length ? lead(g.data.gold, g.match.participants.map((p) => p.teamId === teamOf(g))) : []);
const followedBy = (g: Game, atMs: number, ours: boolean) => g.data.events!.objectives.find((o) => o.atMs > atMs && AFTER_MS >= o.atMs - atMs && (o.teamId === teamOf(g)) === ours);

export function whyItMattered(g: Game, m: Moment): string | null {
  const said: string[] = [];
  const own = m.kind === "objectiveLost" || m.kind === "objectiveTaken";
  const then = own ? undefined : followedBy(g, m.atMs, m.good);
  if (then) said.push(t(m.good ? "postgame.why.thenOurs" : "postgame.why.thenTheirs", { s: Math.round((then.atMs - m.atMs) / 1000), objective: objectiveName(then.kind) }));
  const gold = teamGold(g);
  const from = minute(m.atMs);
  const to = Math.min(gold.length - 1, from + 3);
  const moved = to > from ? gold[to]! - gold[from]! : 0;
  if ((m.good ? moved : -moved) >= 300) said.push(t(m.good ? "postgame.why.gained" : "postgame.why.lost", { n: thousands(Math.abs(moved)) }));
  return said.length > 0 ? said.join(" ") : null;
}

export function nextTime(g: Game, m: Moment): string {
  const events = g.data.events!;
  const mine = g.match.participants[g.me]!;
  const n = minute(m.atMs);
  const where = inZone(m.x, m.y);
  const objective = m.objective ? objectiveName(m.objective) : "";
  const at = minuteAt(m.atMs, g.data.gold?.[g.me]?.length ?? 0);
  switch (m.kind) {
    case "blindDeath": {
      const kill = events.kills.find((k) => k.atMs === m.atMs && k.victim === g.me);
      const attackers = kill && kill.killer !== null ? 1 + kill.assists.length : 0;
      if (attackers >= 3) return t("postgame.next.outnumbered", { n: attackers, min: n, where });
      const richer = m.killer == null ? 0 : (g.data.gold?.[m.killer]?.[at] ?? 0) - (g.data.gold?.[g.me]?.[at] ?? 0);
      if (richer >= 800) return t("postgame.next.richer", { min: n, champion: g.name(m.killer!), n: thousands(richer) });
      if (m.sinceWardS == null || m.sinceWardS * 1000 >= WARD_MS) return t(mine.role === "support" ? "postgame.next.wardSupport" : "postgame.next.ward", { min: n, where });
      return t("postgame.next.warded", { time: duration(m.sinceWardS), min: n, where });
    }
    case "duelWon": {
      const then = followedBy(g, m.atMs, true);
      return then ? t("postgame.next.chained", { objective: objectiveName(then.kind), min: minute(then.atMs) }) : t("postgame.next.duelWon", { where, min: n });
    }
    case "fightWon": {
      const then = followedBy(g, m.atMs, true);
      return then ? t("postgame.next.chained", { objective: objectiveName(then.kind), min: minute(then.atMs) }) : t("postgame.next.fightWon", { score: `${m.ours}-${m.theirs}`, min: n });
    }
    case "fightLost": {
      const behind = -(teamGold(g)[minute(m.atMs)] ?? 0);
      if (behind >= 1500) return t("postgame.next.behind", { min: n, n: thousands(behind) });
      const far = g.match.participants.filter((p, i) => {
        const spot = events.positions[i]?.[minute(m.atMs)];
        return i !== g.me && p.teamId === mine.teamId && spot && (spot[0] !== 0 || spot[1] !== 0) && Math.hypot(spot[0] - m.x, spot[1] - m.y) > FAR;
      }).length;
      return far >= 2 ? t("postgame.next.scattered", { n: far, min: n }) : t("postgame.next.fightLost", { ours: m.ours!, theirs: m.theirs!, where, min: n });
    }
    case "objectiveLost":
      return m.away ? t("postgame.next.objectiveAway", { objective, min: n, before: Math.max(0, n - 1) }) : t("postgame.next.objectiveThere", { objective, min: n });
    case "objectiveTaken":
      return t("postgame.next.objectiveTaken", { objective, min: n });
  }
}

/** Valeurs cumulées à un instant, pour le joueur et son vis-à-vis. */
function duelAt(g: Game, foe: number, atMs: number) {
  const events = g.data.events!;
  const m = minuteAt(atMs, g.data.gold?.[g.me]?.length ?? 0);
  const gap = (series: number[][] | undefined) => {
    const a = series?.[g.me]?.[m];
    const b = series?.[foe]?.[m];
    return a === undefined || b === undefined ? 0 : a - b;
  };
  const deaths = (i: number) => events.kills.filter((k) => k.victim === i && atMs >= k.atMs).length;
  const wards = (i: number) => (events.wards[i] ?? []).filter((w) => atMs >= w).length;
  return { cs: gap(g.data.cs), gold: gap(g.data.gold), damage: gap(g.data.damage), deaths: deaths(foe) - deaths(g.me), wards: wards(g.me) - wards(foe) };
}

/** Écart à partir duquel on en parle, dans l'ordre de préférence à force égale. */
const NOTABLE = { deaths: 2, cs: 15, damage: 2000, wards: 4, gold: 700 } as const;

export function duelTip(g: Game, atMs: number): string | null {
  const foe = facing(g.match, g.me);
  if (foe === null || 3 * MINUTE > atMs) return null;
  const gaps = duelAt(g, foe, atMs);
  const notable = (Object.keys(NOTABLE) as (keyof typeof NOTABLE)[])
    .map((key) => ({ key, gap: gaps[key], weight: Math.abs(gaps[key]) / NOTABLE[key] }))
    .filter((c) => c.weight >= 1)
    .sort((a, b) => Number(a.gap > 0) - Number(b.gap > 0) || b.weight - a.weight);
  const top = notable[0];
  if (!top) return null;
  const jungle = g.match.participants[g.me]!.role === "jungle";
  const key = top.gap > 0 ? `postgame.duelTip.ahead.${top.key}` : `postgame.duelTip.behind.${top.key}${top.key === "cs" && jungle ? "Jungle" : ""}`;
  const value = Math.abs(top.gap);
  return t(key as TKey, { n: top.key === "damage" || top.key === "gold" ? thousands(value) : value, champion: g.name(foe), time: duration(atMs / 1000) });
}

export interface Takeaway {
  text: string;
  atMs: number;
}

/** Un point fort et au plus deux axes de progrès pour la partie. */
export function takeaways(g: Game): { strength: Takeaway | null; improve: Takeaway[] } {
  const events = g.data.events!;
  const team = teamOf(g);
  const role = g.match.participants[g.me]!.role;
  const minutes = g.data.gold?.[g.me]?.length ?? 0;
  const end = Math.max(0, minutes - 1) * MINUTE;
  const foe = facing(g.match, g.me);
  const deaths = events.kills.filter((k) => k.victim === g.me);
  const early = deaths.filter((k) => 10 * MINUTE > k.atMs);
  const wards = events.wards[g.me] ?? [];
  const blind = deaths.filter((k) => !wards.some((w) => k.atMs >= w && WARD_MS > k.atMs - w));
  const missed = events.objectives.filter((o) => o.teamId !== team && !o.players.includes(g.me) && farFrom(g, o));
  const final = foe === null || end === 0 ? null : duelAt(g, foe, end);
  const item = (key: TKey, atMs: number, params: Record<string, string | number> = {}): Takeaway => ({ text: t(key, params), atMs });

  const improve: Takeaway[] = [];
  if (blind.length >= 2) improve.push(item("postgame.takeaway.blind", blind[0]!.atMs, { n: blind.length }));
  if (early.length >= 2) improve.push(item("postgame.takeaway.early", early[0]!.atMs, { n: early.length }));
  else if (deaths.length >= 7) improve.push(item("postgame.takeaway.deaths", deaths[0]!.atMs, { n: deaths.length }));
  if (missed.length >= 2) improve.push(item("postgame.takeaway.objectives", missed[0]!.atMs, { n: missed.length }));
  if (final && role !== "support" && -final.cs >= 20) improve.push(item("postgame.takeaway.cs", end, { n: -final.cs, time: duration(end / 1000) }));
  if (final && -final.wards >= 5) improve.push(item("postgame.takeaway.wards", end, { n: -final.wards }));

  const ours = events.kills.filter((k) => k.killer !== null && g.match.participants[k.killer]!.teamId === team);
  const involved = ours.filter((k) => k.killer === g.me || k.assists.includes(g.me));
  const present = events.objectives.filter((o) => o.teamId === team && o.players.includes(g.me));
  let strength: Takeaway | null = null;
  if (final && role !== "support" && final.cs >= 20) strength = item("postgame.takeaway.csAhead", end, { n: final.cs, time: duration(end / 1000) });
  else if (ours.length >= 8 && involved.length / ours.length >= 0.6) strength = item("postgame.takeaway.present", involved[0]!.atMs, { n: Math.round((involved.length / ours.length) * 100) });
  else if (early.length === 0 && minutes > 10) strength = item("postgame.takeaway.safe", 10 * MINUTE);
  else if (present.length >= 2) strength = item("postgame.takeaway.there", present[0]!.atMs, { n: present.length });
  return { strength, improve: improve.slice(0, 2) };
}

/** D'après la position de la minute : inconnue, on ne reproche rien. */
function farFrom(g: Game, o: { atMs: number; x: number; y: number }) {
  const spot = g.data.events!.positions[g.me]?.[Math.round(o.atMs / MINUTE)];
  return !!spot && (spot[0] !== 0 || spot[1] !== 0) && Math.hypot(spot[0] - o.x, spot[1] - o.y) > FAR;
}
