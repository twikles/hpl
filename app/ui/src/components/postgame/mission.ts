// « Ta prochaine mission » : le défaut le plus fréquent des dix dernières parties, d'après leurs bilans.
import type { EarlyDeaths } from "../../generated/EarlyDeaths";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import { hasExtended } from "../match/match-data";
import { onRift } from "./moments";

const LAST = 10;
export const MIN_GAMES = 5;
const MIN_MISSED = 3;
const MIN_SHARE = 0.4;

export type MissionId = "early" | "deaths" | "control" | "cs" | "kp" | "vision";
interface Rule {
  id: MissionId;
  /** Valeur de la partie ; `null` : cette partie ne compte pas. */
  value(me: MatchParticipant, match: MatchSummary): number | null;
  missed(value: number): boolean;
}

const perMin = (n: number, m: MatchSummary) => n / (m.durationS / 60);
const support = (p: MatchParticipant) => p.role === "support";

const RULES: readonly Rule[] = [
  { id: "deaths", value: (p) => p.deaths, missed: (v) => v >= 7 },
  { id: "control", value: (p) => (hasExtended(p) ? p.controlWardsPlaced : null), missed: (v) => v === 0 },
  { id: "cs", value: (p, m) => (p.role === "top" || p.role === "mid" || p.role === "adc" ? perMin(p.cs, m) : null), missed: (v) => 6 > v },
  {
    id: "kp",
    value: (p, m) => {
      const kills = m.participants.filter((x) => x.teamId === p.teamId).reduce((n, x) => n + x.kills, 0);
      return kills > 0 ? (p.kills + p.assists) / kills : null;
    },
    missed: (v) => 0.4 > v,
  },
  { id: "vision", value: (p, m) => (hasExtended(p) && (support(p) || p.role === "jungle") ? perMin(p.visionScore, m) : null), missed: (v) => 1 > v },
];

const counts = (m: MatchSummary) => !m.remake && onRift(m.queueId) && m.durationS >= 600;

/** Les dix dernières parties regardées, la plus ancienne d'abord. */
const lastGames = (history: readonly MatchSummary[]) =>
  history
    .filter(counts)
    .sort((a, b) => b.gameCreation - a.gameCreation)
    .slice(0, LAST)
    .reverse();

export const missionGames = (history: readonly MatchSummary[]) => lastGames(history).map((m) => m.matchId);

/** Les morts avant 10 minutes viennent des chronologies, lues par le serveur :
 * la règle n'existe qu'une fois toutes lues. */
function earlyRule(early: EarlyDeaths): Rule {
  const known = new Map(early.games.map((g) => [g.matchId, g.deaths]));
  return { id: "early", value: (_, m) => known.get(m.matchId) ?? null, missed: (v) => v >= 1 };
}

/** Les morts avant 10 minutes sont le lot de presque tout le monde : il faut la
 * moitié des parties au moins, et que la partie montrée (`current`) ou deux des
 * trois dernières le justifient. */
const EARLY_SHARE = 0.5;
const RECENT = 3;

function earlyHolds(games: { matchId: string; missed: boolean }[], current: string | undefined) {
  if (games.filter((g) => g.missed).length < EARLY_SHARE * games.length) return false;
  return games.some((g) => g.matchId === current && g.missed) || games.slice(-RECENT).filter((g) => g.missed).length >= 2;
}

export function mission(history: readonly MatchSummary[], puuid: string, early: EarlyDeaths | null = null, current?: string) {
  const played = lastGames(history);
  const rules = early && !early.pending ? [...RULES, earlyRule(early)] : RULES;
  const found = rules.flatMap((rule) => {
    const games = played.flatMap((m) => {
      const me = m.participants.find((p) => p.puuid === puuid);
      const value = me ? rule.value(me, m) : null;
      return value === null ? [] : [{ matchId: m.matchId, value, missed: rule.missed(value) }];
    });
    const missed = games.filter((g) => g.missed).length;
    const share = games.length ? missed / games.length : 0;
    return games.length >= MIN_GAMES && missed >= MIN_MISSED && share >= MIN_SHARE && (rule.id !== "early" || earlyHolds(games, current)) ? [{ id: rule.id, missed, of: games.length, games, share }] : [];
  });
  return found.sort((a, b) => b.share - a.share)[0] ?? null;
}

/** La mission annoncée par les parties d'avant, tenue ou manquée dans celle-ci.
 * Rien si elle n'a pas été montrée, ou si le calcul d'ici en donne une autre :
 * les morts avant 10 minutes demandent le serveur et n'y sont pas. */
export function missionVerdict(history: readonly MatchSummary[], puuid: string, match: MatchSummary): { id: MissionId; held: boolean } | null {
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || !counts(match)) return null;
  const before = mission(history.filter((m) => m.gameCreation < match.gameCreation), puuid);
  const rule = RULES.find((r) => r.id === before?.id);
  if (!rule || announcedMission(me, match.gameCreation) !== rule.id) return null;
  const value = rule.value(me, match);
  return value !== null ? { id: rule.id, held: !rule.missed(value) } : null;
}

/** Au-delà, la mission gardée ne dit plus rien de ton jeu. */
export const MISSION_DAYS = 14;
const IDS: readonly string[] = [...RULES.map((r) => r.id), "early"];
/** Par Riot ID, pas par puuid : celui d'un compte lié par le client n'est pas celui de l'API. */
type Owner = { gameName: string; tagLine: string };
const key = (who: Owner) => `hpl.mission.${who.gameName}#${who.tagLine}`.toLowerCase();

/** `id` `null` : plus rien à travailler. */
type Entry = { id?: unknown; at?: unknown };
/** La dernière, et celle d'avant : une partie rouverte retrouve ce qui lui avait été annoncé. */
type Kept = Entry & { prev?: Entry };

function read(who: Owner): Kept | null {
  try {
    return JSON.parse(localStorage.getItem(key(who)) ?? "null") as Kept | null;
  } catch {
    return null;
  }
}

/** Une liste plus vieille que celle qui a donné la mission gardée ne la change pas. */
function write(who: Owner, id: MissionId | null, at: number) {
  const old = read(who);
  const kept = typeof old?.at === "number" ? old.at : null;
  if (kept !== null && kept > at) return;
  const prev = kept === at ? old?.prev : kept !== null ? { id: old?.id, at: kept } : undefined;
  localStorage.setItem(key(who), JSON.stringify({ id, at, prev }));
}

/** Gardée sur ce PC seulement ; `at` : la partie la plus récente qui l'a donnée. */
export const saveMission = (who: Owner, id: MissionId, at: number) => write(who, id, at);

export const forgetMission = (who: Owner, at: number) => write(who, null, at);

/** La mission d'une entrée, si elle n'est pas périmée à la date `now`. */
function valid(v: Entry | null | undefined, now: number): MissionId | null {
  const fresh = typeof v?.at === "number" && now - v.at <= MISSION_DAYS * 86_400_000;
  return fresh && typeof v?.id === "string" && IDS.includes(v.id) ? (v.id as MissionId) : null;
}

export const storedMission = (who: Owner, now = Date.now()) => valid(read(who), now);

/** Celle que le joueur avait vue avant la partie commencée à `start`. */
function announcedMission(who: Owner, start: number) {
  const kept = read(who);
  const seen = [kept, kept?.prev].find((v) => typeof v?.at === "number" && v.at < start);
  return valid(seen, start);
}
