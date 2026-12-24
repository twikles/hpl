// Conseils d'après-partie, par calculs simples sur la chronologie : sans chiffre qui le montre, pas de conseil.
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t, type TKey } from "../../i18n";
import { duration, thousands } from "../../profile-format";
import { lead } from "../match/GoldCurves";
import { facing, FIRST_WARD_MS, zone, type Moment } from "./moments";
import { endOf, MINUTE, minuteAt } from "./replay";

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
const frames = (g: Game) => g.data.gold?.[g.me]?.length ?? 0;
const frameAt = (g: Game, atMs: number) => minuteAt(atMs, frames(g), endOf(frames(g), g.match.durationS));
const teamOf = (g: Game) => g.match.participants[g.me]!.teamId;
const teamGold = (g: Game) => (g.data.gold?.length === g.match.participants.length ? lead(g.data.gold, g.match.participants.map((p) => p.teamId === teamOf(g))) : []);
const followedBy = (g: Game, atMs: number, ours: boolean) => g.data.events!.objectives.find((o) => o.atMs > atMs && AFTER_MS >= o.atMs - atMs && (o.teamId === teamOf(g)) === ours);

/** Notre objectif juste après, auquel le joueur a pris part. */
const chainedAfter = (g: Game, atMs: number) => {
  const then = followedBy(g, atMs, true);
  return then?.players.includes(g.me) ? then : undefined;
};

/** Alliés loin du combat, sans compter les morts ni les positions douteuses : il faut
 * être loin sur l'image d'avant et sur celle d'après, et ne pas figurer dans le combat. */
function alliesFar(g: Game, m: Moment) {
  const events = g.data.events!;
  const fighting = new Set(events.kills.filter((k) => k.atMs >= m.atMs && 30_000 >= k.atMs - m.atMs).flatMap((k) => [k.victim, k.killer, ...k.assists]));
  const dead = (i: number) => events.kills.some((k) => k.victim === i && m.atMs > k.atMs && MINUTE >= m.atMs - k.atMs);
  const away = (spot: readonly [number, number] | undefined) => !!spot && (spot[0] !== 0 || spot[1] !== 0) && Math.hypot(spot[0] - m.x, spot[1] - m.y) > FAR;
  return g.match.participants.filter(
    (p, i) => i !== g.me && p.teamId === teamOf(g) && !fighting.has(i) && !dead(i) && away(events.positions[i]?.[minute(m.atMs)]) && away(events.positions[i]?.[minute(m.atMs) + 1]),
  ).length;
}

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
  // L'image d'avant : la suivante compte déjà l'or de l'élimination.
  const before = Math.min(Math.max(0, frames(g) - 1), minute(m.atMs));
  switch (m.kind) {
    case "blindDeath": {
      const kill = events.kills.find((k) => k.atMs === m.atMs && k.victim === g.me);
      const attackers = kill && kill.killer !== null ? 1 + kill.assists.length : 0;
      if (attackers >= 3) return t("postgame.next.outnumbered", { n: attackers, min: n, where });
      const richer = m.killer == null ? 0 : (g.data.gold?.[m.killer]?.[before] ?? 0) - (g.data.gold?.[g.me]?.[before] ?? 0);
      if (richer >= 800) return t("postgame.next.richer", { min: n, champion: g.name(m.killer!), n: thousands(richer) });
      // Ce moment n'existe que sans balise récente.
      return t(mine.role === "support" ? "postgame.next.wardSupport" : "postgame.next.ward", { min: n, where });
    }
    case "duelWon": {
      const then = chainedAfter(g, m.atMs);
      return then ? t("postgame.next.chained", { objective: objectiveName(then.kind), min: minute(then.atMs) }) : t("postgame.next.duelWon", { where, min: n });
    }
    case "fightWon": {
      const then = chainedAfter(g, m.atMs);
      return then ? t("postgame.next.chained", { objective: objectiveName(then.kind), min: minute(then.atMs) }) : t("postgame.next.fightWon", { score: `${m.ours}-${m.theirs}`, min: n });
    }
    case "fightLost": {
      const behind = -(teamGold(g)[minute(m.atMs)] ?? 0);
      if (behind >= 1500) return t("postgame.next.behind", { min: n, n: thousands(behind) });
      const far = alliesFar(g, m);
      return far >= 2 ? t("postgame.next.scattered", { n: far, min: n }) : t("postgame.next.fightLost", { ours: m.ours!, theirs: m.theirs!, where, min: n });
    }
    case "objectiveLost":
      if (m.away) return t("postgame.next.objectiveAway", { objective, min: n, before: Math.max(0, n - 1) });
      // Position inconnue : on ne dit pas qu'il était là.
      return t(m.myZone ? "postgame.next.objectiveThere" : "postgame.next.objectiveUnknown", { objective, min: n });
    case "objectiveTaken":
      return t("postgame.next.objectiveTaken", { objective, min: n });
  }
}

/** Valeurs cumulées à un instant, pour le joueur et son vis-à-vis. */
function duelAt(g: Game, foe: number, atMs: number) {
  const events = g.data.events!;
  const m = frameAt(g, atMs);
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
  const role = g.match.participants[g.me]!.role;
  const notable = (Object.keys(NOTABLE) as (keyof typeof NOTABLE)[])
    // Le support ne farme pas : ni sbires ni or à rattraper.
    .filter((key) => role !== "support" || (key !== "cs" && key !== "gold"))
    .map((key) => ({ key, gap: gaps[key], weight: Math.abs(gaps[key]) / NOTABLE[key] }))
    .filter((c) => c.weight >= 1)
    .sort((a, b) => Number(a.gap > 0) - Number(b.gap > 0) || b.weight - a.weight);
  const top = notable[0];
  if (!top) return null;
  const jungle = role === "jungle" && (top.key === "cs" || top.key === "damage");
  const key = top.gap > 0 ? `postgame.duelTip.ahead.${top.key}` : `postgame.duelTip.behind.${top.key}${jungle ? "Jungle" : ""}`;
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
  const minutes = frames(g);
  const end = endOf(minutes, g.match.durationS);
  const foe = facing(g.match, g.me);
  const deaths = events.kills.filter((k) => k.victim === g.me);
  const early = deaths.filter((k) => 10 * MINUTE > k.atMs);
  const wards = events.wards[g.me] ?? [];
  // Avant 2:00, personne n'a encore à poser de balise.
  const late = deaths.filter((k) => k.atMs >= FIRST_WARD_MS);
  const blind = late.filter((k) => !wards.some((w) => k.atMs >= w && WARD_MS > k.atMs - w));
  // Les larves ne comptent pas comme un objectif manqué, comme dans les moments.
  const objectives = events.objectives.filter((o) => o.kind !== "grubs");
  const missed = objectives.filter((o) => o.teamId !== team && !o.players.includes(g.me) && farFrom(g, o));
  const final = foe === null || end === 0 ? null : duelAt(g, foe, end);
  const item = (key: TKey, atMs: number, params: Record<string, string | number> = {}): Takeaway => ({ text: t(key, params), atMs });

  const improve: Takeaway[] = [];
  // Trois au moins et la moitié des morts : à deux, presque chaque partie le montrait.
  if (blind.length >= 3 && blind.length * 2 >= late.length) improve.push(item("postgame.takeaway.blind", blind[0]!.atMs, { n: blind.length }));
  if (early.length >= 2) improve.push(item("postgame.takeaway.early", early[0]!.atMs, { n: early.length }));
  else if (deaths.length >= 7) improve.push(item("postgame.takeaway.deaths", deaths[0]!.atMs, { n: deaths.length }));
  if (missed.length >= 2) improve.push(item("postgame.takeaway.objectives", missed[0]!.atMs, { n: missed.length }));
  if (final && role !== "support" && -final.cs >= 20) improve.push(item("postgame.takeaway.cs", end, { n: -final.cs, time: duration(end / 1000) }));
  if (final && -final.wards >= 5) improve.push(item("postgame.takeaway.wards", end, { n: -final.wards }));

  const ours = events.kills.filter((k) => k.killer !== null && g.match.participants[k.killer]!.teamId === team);
  const involved = ours.filter((k) => k.killer === g.me || k.assists.includes(g.me));
  const present = objectives.filter((o) => o.teamId === team && o.players.includes(g.me));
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
