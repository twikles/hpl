import { describe, expect, it } from "vitest";
import { ME_PUUID } from "../../fixtures";
import { lensGames, measure, rankRange, windows } from "./metrics";
import { lensMatch } from "./test-matches";

const games = (n: number) => Array.from({ length: n }, (_, i) => lensMatch(i));

describe("Lens : fenêtres", () => {
  it("les N dernières et les N précédentes, disjointes", () => {
    const { current, previous } = windows(lensGames(games(25), [], ME_PUUID), 10);
    expect(current.map((g) => g.matchId)).toEqual(games(10).map((m) => m.matchId));
    expect(previous.map((g) => g.matchId)).toEqual(games(20).slice(10).map((m) => m.matchId));
  });

  it("les remakes ne comptent ni d'un côté ni de l'autre", () => {
    const all = games(12);
    all[1] = lensMatch(1, { remake: true });
    const { current, previous } = windows(lensGames(all, [], ME_PUUID), 10);
    expect(current).toHaveLength(10);
    expect(current.map((g) => g.matchId)).not.toContain(all[1]!.matchId);
    expect(previous).toHaveLength(1);
  });
});

describe("Lens : mesures", () => {
  it("un taux par minute divise les totaux, avec le nombre de parties qui ont la donnée", () => {
    const list = lensGames([lensMatch(0, { durationS: 600, me: { cs: 100 } }), lensMatch(1, { durationS: 1800, me: { cs: 100 } })], [], ME_PUUID);
    expect(measure("csMin", list)).toEqual({ value: 5, games: 2 });
  });

  it("vision à zéro pour les dix : donnée absente, pas un zéro", () => {
    const list = lensGames([lensMatch(0, { noVision: true })], [], ME_PUUID);
    expect(measure("visionMin", list)).toEqual({ value: null, games: 0 });
  });

  it("temps passé mort absent des parties sans détail", () => {
    const list = lensGames([lensMatch(0, { me: { extras: null } })], [], ME_PUUID);
    expect(measure("timeDead", list).value).toBeNull();
  });
});

describe("Lens : tranche du rang", () => {
  // Même table que `TierRange::for_own_tier` côté Rust.
  it.each([
    ["IRON", "ALL", "SILVER"],
    ["BRONZE", "ALL", "SILVER"],
    ["SILVER", "SILVER", "GOLD"],
    ["GOLD", "GOLD", "PLATINUM"],
    ["PLATINUM", "PLATINUM", "EMERALD"],
    ["EMERALD", "EMERALD", "DIAMOND"],
    ["DIAMOND", "DIAMOND", null],
    ["MASTER", "MASTER", null],
    ["CHALLENGER", "MASTER", null],
  ])("%s", (tier, min, max) => {
    expect(rankRange(tier)).toEqual({ min, max });
  });
});
