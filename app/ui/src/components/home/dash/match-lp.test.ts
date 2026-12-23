import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory } from "../../../fixtures";
import type { LpPoint } from "../../../generated/LpPoint";
import { matchLp } from "./dash-data";

const match = { ...sampleHistory(0, ME_PUUID).matches[0]!, queueId: 420, remake: false };
const win = match.participants.find((p) => p.puuid === ME_PUUID)!.win;
const sign = win ? 1 : -1;
const end = match.gameCreation + match.durationS * 1000;
const point = (at: number, lp: number, wins: number, losses: number): LpPoint => ({ at, tier: "GOLD", division: "II", lp, wins, losses });
const close = [point(match.gameCreation - 1000, 40, 0, 0), point(end + 1000, 40 + sign * 18, win ? 1 : 0, win ? 0 : 1)];

describe("LP d'une partie", () => {
  it("relevés proches : écart certain, même si le serveur en donne un autre", () => {
    expect(matchLp(match, ME_PUUID, close, [{ matchId: match.matchId, delta: sign * 30 }])).toEqual({ delta: sign * 18, approx: false });
  });

  it("relevés lointains : l'écart du serveur, marqué approché", () => {
    expect(matchLp(match, ME_PUUID, [], [{ matchId: match.matchId, delta: sign * 21 }])).toEqual({ delta: sign * 21, approx: true });
  });

  it("rien pour une autre partie, un signe contraire au résultat ou un écart invraisemblable", () => {
    for (const games of [undefined, [{ matchId: "autre", delta: sign * 20 }], [{ matchId: match.matchId, delta: -sign * 20 }], [{ matchId: match.matchId, delta: sign * 90 }]]) {
      expect(matchLp(match, ME_PUUID, [], games)).toBeNull();
    }
  });
});
