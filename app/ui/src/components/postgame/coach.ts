// Conseils d'après-partie, par calculs simples sur la chronologie : sans chiffre qui le montre, pas de conseil.
import { count } from "../../format";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t, type TKey } from "../../i18n";
import { duration } from "../../profile-format";
import { lead } from "../match/GoldCurves";
import { facing, FIRST_WARD_MS, type Moment } from "./moments";
import { endOf, MINUTE, minuteAt } from "./replay";

export interface Game {
  match: MatchSummary;
  data: MatchTimeline;
  /** Place du joueur dans `participants`. */
  me: number;
}

/** Fenêtre pour « juste après », et pour une balise « récente ». */
const AFTER_MS = 90_000;
const WARD_MS = 90_000;
/** Distance, en unités de la Faille, au-delà de laquelle un allié n'est pas au combat. */
const FAR = 4000;

const minute = (atMs: number) => Math.floor(atMs / MINUTE);
const objectiveName = (kind: string) => t(`postgame.objective.${kind}` as TKey);
const frames = (g: Game) => g.data.gold?.[g.me]?.length ?? 0;
const frameAt = (g: Game, atMs: number) => minuteAt(atMs, frames(g), endOf(frames(g), g.match.durationS));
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
  if ((m.good ? moved : -moved) >= 300) said.push(t(m.good ? "postgame.why.gained" : "postgame.why.lost", { n: count(Math.abs(moved)) }));
  return said.length > 0 ? said.join(" ") : null;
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

export interface Takeaway {
  text: string;
  atMs: number;
}

/** Le conseil de la partie : l'axe de progrès le plus utile, sinon le point fort ; `null` si rien ne ressort. */
export function takeaway(g: Game): (Takeaway & { good: boolean }) | null {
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
  const worst = improve[0];
  return worst ? { ...worst, good: false } : strength && { ...strength, good: true };
}

/** D'après la position de la minute : inconnue, on ne reproche rien. */
function farFrom(g: Game, o: { atMs: number; x: number; y: number }) {
  const spot = g.data.events!.positions[g.me]?.[Math.round(o.atMs / MINUTE)];
  return !!spot && (spot[0] !== 0 || spot[1] !== 0) && Math.hypot(spot[0] - o.x, spot[1] - o.y) > FAR;
}
