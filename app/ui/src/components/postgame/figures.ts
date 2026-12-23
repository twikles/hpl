// Comparaison à sa moyenne sur le champion, et la phrase de résumé de la bannière.
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import { hasExtended, killParticipation } from "../match/match-data";

const MIN_OTHERS = 3;
/** En deçà de cet écart relatif, c'est « comme d'habitude ». */
const SAME = 0.05;
export type AverageId = "cs" | "damage" | "deaths" | "vision";

const VALUES: Record<AverageId, (p: MatchParticipant, m: MatchSummary) => number | null> = {
  cs: (p, m) => p.cs / (m.durationS / 60),
  damage: (p, m) => p.damage / (m.durationS / 60),
  deaths: (p) => p.deaths,
  vision: (p) => (hasExtended(p) ? p.visionScore : null),
};

export function championAverages(current: MatchSummary, history: readonly MatchSummary[], puuid: string) {
  const me = current.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  const others = history.flatMap((match) => {
    const p = match.participants.find((x) => x.puuid === puuid);
    const counts = match.matchId !== current.matchId && !match.remake && match.durationS >= 600 && !NO_AVERAGE.includes(match.queueId);
    return counts && p?.championId === me.championId ? [{ p, match }] : [];
  });
  if (MIN_OTHERS > others.length) return null;
  const rows = (Object.keys(VALUES) as AverageId[]).flatMap((id) => {
    const mine = VALUES[id](me, current);
    const known = others.flatMap((o) => VALUES[id](o.p, o.match) ?? []);
    if (mine === null || MIN_OTHERS > known.length) return [];
    const average = known.reduce((n, v) => n + v, 0) / known.length;
    const above = SAME * average >= Math.abs(mine - average) ? null : mine > average;
    // Pour les morts, moins vaut mieux.
    const good = above === null ? null : above !== (id === "deaths");
    return [{ id, mine, average, above, good }];
  });
  return { games: others.length, championId: me.championId, championName: me.championName, rows };
}

const NO_AVERAGE: readonly number[] = [450, 720, 2400];

export type Phrase = "fewDeaths" | "laneWon" | "laneWonLost" | "cameBack" | "laneLost" | "deaths" | "everywhere";

/** Le fait le plus net de la partie ; `null` plutôt qu'une phrase creuse. `lane` : écart d'or de voie. */
export function phrase(match: MatchSummary, puuid: string, lane: number | null): Phrase | null {
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || match.remake) return null;
  if (2 >= me.deaths) return "fewDeaths";
  if (!me.win && me.deaths >= 8) return "deaths";
  if (lane !== null && lane >= 500) return me.win ? "laneWon" : "laneWonLost";
  if (lane !== null && -lane >= 500) return me.win ? "cameBack" : "laneLost";
  return (killParticipation(me, match) ?? 0) >= 0.6 ? "everywhere" : null;
}
