import { describe, expect, it } from "vitest";
import { sampleHistory } from "../../../fixtures";
import { inSeason } from "./dash-data";

describe("parties de la saison affichée", () => {
  it("écarte les parties d'avant le début de saison ; début inconnu : tout reste", () => {
    const [a, b] = sampleHistory(0, "puuid-me").matches;
    const start = Date.UTC(2026, 0, 8);
    const list = [
      { ...a!, gameCreation: Date.UTC(2026, 0, 9) },
      { ...b!, gameCreation: Date.UTC(2025, 10, 20) },
    ];
    expect(inSeason(list, start)).toEqual([list[0]]);
    expect(inSeason(list, undefined)).toEqual(list);
    expect(inSeason(list, 0)).toEqual(list);
  });
});
