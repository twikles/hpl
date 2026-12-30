import { expect, it } from "vitest";
import type { LivePlayerDetail } from "../../generated/LivePlayerDetail";
import { sampleHistory, sampleLiveDetails, sampleLiveGame } from "../../fixtures";
import { rankTags, recentOf, teamAverage } from "./scout-data";

const detail = (points: number, wins: number, losses: number): LivePlayerDetail => ({
  puuid: "a",
  solo: { queue: "solo", tier: "GOLD", division: "I", lp: 1, wins, losses },
  flex: null,
  mastery: { level: 1, points },
});

it("étiquettes tirées du rang et de la maîtrise", () => {
  expect(rankTags(detail(0, 30, 20)).map((t) => t.key)).toEqual(["first", "strong"]);
  expect(rankTags(detail(250_000, 10, 30)).map((t) => t.key)).toEqual(["main", "weak"]);
  // Trop peu de parties : le taux ne dit rien.
  expect(rankTags(detail(5000, 9, 1))).toEqual([]);
  expect(rankTags(undefined)).toEqual([]);
});

it("dix dernières parties au plus, sans les annulées, avec leur bilan", () => {
  const me = sampleLiveGame().participants[2]!;
  const recent = recentOf(sampleHistory(0, me.puuid).matches, me);
  expect(recent.games).toHaveLength(10);
  expect(recent.wins).toBe(recent.games.filter((g) => g.me.win).length);
  expect(recent.champion.wins + recent.champion.losses).toBeLessThanOrEqual(10);
});

it("moyenne d'équipe sur les seuls joueurs classés et visibles", () => {
  const players = sampleLiveGame().participants.slice(5);
  expect(teamAverage(players, null)).toBeNull();
  expect(teamAverage(players, sampleLiveDetails())!.winRate).toBeCloseTo(50 / 90);
});
