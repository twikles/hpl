import { describe, expect, it } from "vitest";
import { sampleDetails, sampleDraft, tierEntry } from "../../fixtures";
import type { RankAverages } from "../../generated/RankAverages";
import { championAxes, teamRadar, teamWinRate } from "./estimate";

const entry = (id: number, winRate: number, games = 500) => tierEntry(id, "mid", { winRate, games });
const picks = sampleDraft().enemies;
const averages = (over: Partial<RankAverages> = {}): RankAverages => ({
  championId: 1, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null,
  games: 800, lowData: false, durationS: 1800, kills: 5, deaths: 5, assists: 5,
  csPerMin: 7, goldPerMin: 400, damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 1, ...over,
});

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

describe("radar", () => {
  it("début, milieu et fin viennent du winrate par durée, pondéré par les parties", () => {
    const d = sampleDetails({
      byDuration: [
        { fromMin: 15, games: 100, winRate: 0.4 },
        { fromMin: 20, games: 300, winRate: 0.6 },
        { fromMin: 30, games: 50, winRate: 0.5 },
        { fromMin: 40, games: 60, winRate: 0.45 },
      ],
    });
    expect(championAxes(d, averages())).toEqual({ early: expect.closeTo(0.55, 5), mid: 0.5, late: 0.45, dealt: 700, taken: 600 });
  });

  it("échantillon trop mince sur une tranche de durée ou sur les moyennes : champion écarté", () => {
    const thin = sampleDetails({ byDuration: [{ fromMin: 15, games: 100, winRate: 0.5 }] });
    expect(championAxes(thin, averages())).toBeNull();
    const full = sampleDetails({ byDuration: [15, 30, 40].map((fromMin) => ({ fromMin, games: 100, winRate: 0.5 })) });
    expect(championAxes(full, averages({ lowData: true }))).toBeNull();
    expect(championAxes(full, averages({ games: 10 }))).toBeNull();
  });

  it("équipe : moyenne à partir de trois champions", () => {
    const a = { early: 0.5, mid: 0.5, late: 0.5, dealt: 600, taken: 500 };
    expect(teamRadar([a, a, null])).toBeNull();
    expect(teamRadar([a, a, { ...a, dealt: 900 }])).toMatchObject({ dealt: 700, early: 0.5 });
  });
});
