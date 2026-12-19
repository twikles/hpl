import type { MatchScores } from "../../generated/MatchScores";
import type { PlayerScore } from "../../generated/PlayerScore";

/** Note du joueur dans une partie ; `null` si le serveur n'envoie pas de notes (ancien serveur) ou pas pour ce joueur. */
export function scoreOf(scores: readonly MatchScores[] | undefined, matchId: string, puuid: string): PlayerScore | null {
  return scores?.find((s) => s.matchId === matchId)?.players.find((p) => p.puuid === puuid) ?? null;
}
