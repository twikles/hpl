import type { MatchScores } from "../../generated/MatchScores";
import type { PlayerScore } from "../../generated/PlayerScore";
import { t } from "../../i18n";

/** Note du joueur dans une partie ; `null` si le serveur n'envoie pas de notes (ancien serveur) ou pas pour ce joueur. */
export function scoreOf(scores: readonly MatchScores[] | undefined, matchId: string, puuid: string): PlayerScore | null {
  return scores?.find((s) => s.matchId === matchId)?.players.find((p) => p.puuid === puuid) ?? null;
}

/** `1er`, `2e`… */
export const ordinal = (n: number) => t(n === 1 ? "dash.rank.first" : "dash.rank.nth", { n });
/** Couleur de l'anneau selon la note /100. */
export const scoreTone = (points: number) => (points >= 90 ? "top" : points >= 80 ? "high" : points >= 50 ? "mid" : "low");
