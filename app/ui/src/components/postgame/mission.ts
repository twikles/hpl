// « Ta prochaine mission » : le défaut le plus fréquent des dix dernières parties, d'après leurs bilans.
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import { hasExtended } from "../match/match-data";
import { NO_LANES } from "./moments";

const LAST = 10;
const MIN_GAMES = 5;
const MIN_MISSED = 3;
const MIN_SHARE = 0.4;

export type MissionId = "deaths" | "control" | "cs" | "kp" | "vision";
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

export function mission(history: readonly MatchSummary[], puuid: string) {
  const played = history
    .filter((m) => !m.remake && !NO_LANES.includes(m.queueId) && m.durationS >= 600)
    .sort((a, b) => b.gameCreation - a.gameCreation)
    .slice(0, LAST)
    .reverse();
  const found = RULES.flatMap((rule) => {
    const games = played.flatMap((m) => {
      const me = m.participants.find((p) => p.puuid === puuid);
      const value = me ? rule.value(me, m) : null;
      return value === null ? [] : [{ matchId: m.matchId, value, missed: rule.missed(value) }];
    });
    const missed = games.filter((g) => g.missed).length;
    const share = games.length ? missed / games.length : 0;
    return games.length >= MIN_GAMES && missed >= MIN_MISSED && share >= MIN_SHARE ? [{ id: rule.id, missed, of: games.length, games, share }] : [];
  });
  return found.sort((a, b) => b.share - a.share)[0] ?? null;
}
