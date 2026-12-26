import { describe, expect, it } from "vitest";
import { sampleDraft, tierEntry } from "../../fixtures";
import { teamWinRate } from "./estimate";

const entry = (id: number, winRate: number, games = 500) => tierEntry(id, "mid", { winRate, games });
const picks = sampleDraft().enemies;

describe("winrate moyen d'une équipe", () => {
  it("moyenne les champions assez joués, à partir de trois", () => {
    const entries = [entry(122, 0.5), entry(245, 0.52), entry(238, 0.54)];
    expect(teamWinRate(picks, entries)).toEqual({ winRate: expect.closeTo(0.52, 5), champions: 3 });
  });

  it("sous trois champions fiables : rien", () => {
    expect(teamWinRate(picks, [entry(122, 0.5), entry(245, 0.52), entry(238, 0.54, 20)])).toBeNull();
    expect(teamWinRate([], [])).toBeNull();
  });

  it("un champion seulement survolé ne compte pas ; la position donnée choisit la ligne", () => {
    const allies = sampleDraft().allies.map((p, i) => ({ ...p, hovering: i === 0 }));
    const entries = [
      tierEntry(266, "top", { winRate: 0.9, games: 500 }),
      tierEntry(64, "jungle", { winRate: 0.5, games: 500 }),
      tierEntry(64, "mid", { winRate: 0.1, games: 900 }),
      tierEntry(103, "mid", { winRate: 0.53, games: 500 }),
      tierEntry(222, "adc", { winRate: 0.51, games: 500 }),
    ];
    expect(teamWinRate(allies, entries)).toEqual({ winRate: expect.closeTo(0.5133, 3), champions: 3 });
  });
});
