import { onRift } from "./moments";
// Comparaison à sa moyenne sur le champion.
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import { hasExtended } from "../match/match-data";

const MIN_OTHERS = 3;
/** En deçà de cet écart relatif, c'est « comme d'habitude ». */
const SAME = 0.05;
export type AverageId = "cs" | "damage" | "deaths" | "vision";

/** Ce qu'une partie apporte : `[numérateur, dénominateur]`, minutes pour ce qui se compte par minute. */
const VALUES: Record<AverageId, (p: MatchParticipant, m: MatchSummary) => readonly [number, number] | null> = {
  cs: (p, m) => [p.cs, m.durationS / 60],
  damage: (p, m) => [p.damage, m.durationS / 60],
  deaths: (p) => [p.deaths, 1],
  vision: (p) => (hasExtended(p) ? [p.visionScore, 1] : null),
};

export function championAverages(current: MatchSummary, history: readonly MatchSummary[], puuid: string) {
  const me = current.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  const others = history.flatMap((match) => {
    const p = match.participants.find((x) => x.puuid === puuid);
    const counts = match.matchId !== current.matchId && !match.remake && match.durationS >= 600 && onRift(match.queueId);
    return counts && p?.championId === me.championId ? [{ p, match }] : [];
  });
  if (MIN_OTHERS > others.length) return null;
  const rows = (Object.keys(VALUES) as AverageId[]).flatMap((id) => {
    const own = VALUES[id](me, current);
    const known = others.map((o) => VALUES[id](o.p, o.match)).filter((v) => v !== null);
    if (own === null || MIN_OTHERS > known.length) return [];
    const mine = own[0] / own[1];
    // Total sur total, comme partout ailleurs dans le profil.
    const average = known.reduce((n, v) => n + v[0], 0) / known.reduce((n, v) => n + v[1], 0);
    const above = SAME * average >= Math.abs(mine - average) ? null : mine > average;
    // Pour les morts, moins vaut mieux.
    const good = above === null ? null : above !== (id === "deaths");
    return [{ id, mine, average, above, good }];
  });
  return { games: others.length, championId: me.championId, championName: me.championName, rows };
}

