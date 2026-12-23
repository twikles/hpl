import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { average, gamesOf, MIN_GAMES, type MetricId } from "../profile/tiles-format";

export type Averaged = "kda" | "kp" | "csMin" | "dmgMin" | "visionMin";
const WANTED: readonly Averaged[] = ["kda", "kp", "csMin", "dmgMin", "visionMin"] satisfies readonly MetricId[];

/**
 * Écart de cette partie à la moyenne des autres parties lues ; `null` sous `MIN_GAMES`.
 * La partie regardée ne compte pas dans sa propre moyenne.
 */
export function vsAverage(current: MatchSummary, history: readonly MatchSummary[], puuid: string, scores?: readonly MatchScores[]) {
  const others = gamesOf(history.filter((m) => m.matchId !== current.matchId), puuid, scores);
  const [mine] = gamesOf([current], puuid, scores);
  if (!mine || others.length < MIN_GAMES) return null;
  const delta = {} as Record<Averaged, number | null>;
  for (const id of WANTED) {
    const value = average(id, [mine]);
    const base = average(id, others);
    delta[id] = value === null || base === null ? null : value - base;
  }
  return { games: others.length, delta };
}
