import { describe, expect, it } from "vitest";
import { sampleMatch, ME_PUUID } from "../../../fixtures";
import type { LpPoint } from "../../../generated/LpPoint";
import { lpDelta } from "./dash-data";

const solo = () => ({ ...sampleMatch(0, 1_000_000_000_000), queueId: 420, durationS: 1800 });
const at = (ms: number, lp: number, wins: number, losses: number): LpPoint => ({ at: ms, tier: "EMERALD", division: "II", lp, wins, losses });

describe("LP d'une partie", () => {
  const m = solo(); // victoire
  const end = m.gameCreation + m.durationS * 1000;

  it("connus quand une seule partie sépare les deux relevés", () => {
    expect(lpDelta(m, ME_PUUID, [at(m.gameCreation - 1, 40, 10, 9), at(end + 1, 58, 11, 9)])).toBe(18);
  });
  it("inconnus sans relevé des deux côtés, avec deux parties entre eux, ou hors solo/duo", () => {
    expect(lpDelta(m, ME_PUUID, [at(end + 1, 58, 11, 9)])).toBeNull();
    expect(lpDelta(m, ME_PUUID, [at(m.gameCreation - 1, 40, 10, 9), at(end + 1, 58, 12, 9)])).toBeNull();
    expect(lpDelta({ ...m, queueId: 440 }, ME_PUUID, [at(m.gameCreation - 1, 40, 10, 9), at(end + 1, 58, 11, 9)])).toBeNull();
  });
  it("inconnus quand le bilan des relevés contredit le résultat", () => {
    expect(lpDelta(m, ME_PUUID, [at(m.gameCreation - 1, 40, 10, 9), at(end + 1, 22, 10, 10)])).toBeNull();
  });
});
