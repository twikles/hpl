import { describe, expect, it } from "vitest";
import { sampleMatch, ME_PUUID } from "../../../fixtures";
import type { LpPoint } from "../../../generated/LpPoint";
import { regionLabel, lpDelta, seasonYear } from "./dash-data";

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
  const H = 3_600_000;
  const lp = (before: [number, number], after: [number, number]) =>
    lpDelta(m, ME_PUUID, [at(before[0], before[1], 10, 9), at(after[0], after[1], 11, 9)]);
  it("inconnus quand un relevé est trop loin de la partie", () => {
    expect(lp([m.gameCreation - 3 * H, 40], [end + 1, 58])).toBeNull();
    expect(lp([m.gameCreation - 1, 40], [end + 2 * H, 58])).toBeNull();
    expect(lp([m.gameCreation - H, 40], [end + H / 2, 58])).toBe(18);
  });
  it("inconnus quand le signe ou l'amplitude ne collent pas avec une partie", () => {
    expect(lp([m.gameCreation - 1, 40], [end + 1, 22])).toBeNull();
    expect(lp([m.gameCreation - 1, 40], [end + 1, 40])).toBeNull();
    expect(lp([m.gameCreation - 1, 10], [end + 1, 99])).toBeNull();
  });
});

describe("badge de région", () => {
  it("sigle sans numéro ; région inconnue : pas de badge", () => {
    expect(regionLabel("euw1")).toBe("EUW");
    expect(regionLabel("KR")).toBe("KR");
    expect(regionLabel("")).toBeNull();
    expect(regionLabel(undefined)).toBeNull();
  });
});

describe("saison", () => {
  it("donne l'année du début de saison, rien sans date", () => {
    expect(seasonYear(Date.UTC(2026, 0, 8, 12))).toBe(2026);
    expect(seasonYear(0)).toBeNull();
    expect(seasonYear(undefined)).toBeNull();
  });
});
