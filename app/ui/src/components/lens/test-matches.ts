// Parties inventées pour les tests de Lens : la n-ième plus récente.
import { ME_PUUID, sampleCatalog, sampleMatch } from "../../fixtures";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";

export const NOW = Date.UTC(2026, 11, 20, 12);

export function lensMatch(
  n: number,
  { me = {}, noVision = false, ...over }: Partial<MatchSummary> & { me?: Partial<MatchParticipant>; noVision?: boolean } = {},
): MatchSummary {
  const base = sampleMatch(0, NOW, ME_PUUID);
  return {
    ...base,
    matchId: `EUW1_L${n}`,
    queueId: 420,
    gameCreation: NOW - n * 86_400_000,
    durationS: 1800,
    remake: false,
    participants: base.participants.map((p) => {
      const blind = noVision ? { visionScore: 0, wardsPlaced: 0, wardsKilled: 0, controlWardsPlaced: 0 } : {};
      if (p.puuid !== ME_PUUID) return { ...p, ...blind };
      return { ...p, championId: 103, championName: sampleCatalog().championNames[103]!, role: "mid" as const, kills: 6, deaths: 4, assists: 6, win: true, ...me, ...blind };
    }),
    ...over,
  };
}
