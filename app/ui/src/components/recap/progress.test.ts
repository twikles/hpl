import { beforeEach, describe, expect, it } from "vitest";
import type { RankAverages } from "../../generated/RankAverages";
import type { LensGame } from "../lens/metrics";
import { compare, followUp, readFocus, suggest, writeFocus, type Focus } from "./progress";

const game = (at: number, over: Partial<LensGame> = {}): LensGame => ({
  matchId: `EUW1_${at}`, at, queueId: 420, championId: 103, championName: "Ahri", role: "mid", win: true, durationS: 1800,
  kills: 6, deaths: 5, assists: 7, teamKills: 25, teamDamage: 90000, damage: 22800, taken: 18000, mitigated: 9000,
  cs: 213, gold: 12000, objectiveDamage: 0, turretDamage: 0, turrets: 0, dragons: 0, barons: 0,
  vision: { score: 24, placed: 8, control: 1, destroyed: 2 }, timeDeadS: 100, score: null, axes: null, ...over,
});
const many = (n: number, over: (i: number) => Partial<LensGame> = () => ({})) => Array.from({ length: n }, (_, i) => game(i + 1, over(i)));
const avg = (over: Partial<RankAverages> = {}): RankAverages => ({
  championId: 103, role: "mid", patch: "26.24", fromPreviousPatch: false, bracket: "GOLD", bracketMax: "PLATINUM",
  games: 1200, lowData: false, durationS: 1800, kills: 6, deaths: 5, assists: 7, csPerMin: 7.1, goldPerMin: 400,
  damagePerMin: 760, damageTakenPerMin: 600, visionPerMin: 0.8, ...over,
});

describe("compare", () => {
  it("rien sous 5 parties à soi, ni sur une moyenne trop maigre", () => {
    expect(compare(many(4, () => ({ deaths: 9 })), avg(), "mid")).toEqual([]);
    expect(compare(many(8, () => ({ deaths: 9 })), avg({ lowData: true }), "mid")).toEqual([]);
  });

  it("classe l'écart le plus net en premier, et les morts comptent à l'envers", () => {
    const out = compare(many(12, (i) => ({ deaths: 8 + (i % 2), cs: 200 + (i % 3) * 10 })), avg(), "mid");
    expect(out[0]).toMatchObject({ id: "deaths", games: 12, mine: 8.5, reference: 5, behind: true, confidence: "high" });
  });

  it("confiance : faible sur un écart proche du bruit, moyenne sous 10 parties", () => {
    const noisy = compare(many(6, (i) => ({ deaths: [3, 9, 4, 10, 5, 8][i]! })), avg(), "mid").find((g) => g.id === "deaths")!;
    expect(noisy).toMatchObject({ behind: true, confidence: "low" });
    const clear = compare(many(6, (i) => ({ deaths: 8 + (i % 2) })), avg(), "mid").find((g) => g.id === "deaths")!;
    expect(clear.confidence).toBe("medium");
  });

  it("un écart minime ou favorable n'est pas un retard", () => {
    const out = compare(many(10, () => ({ deaths: 3 })), avg(), "mid");
    expect(out.find((g) => g.id === "deaths")!.behind).toBe(false);
    expect(out.find((g) => g.id === "csMin")!.behind).toBe(false);
  });

  it("un support n'est jugé ni sur les sbires ni sur les dégâts", () => {
    const ids = compare(many(8), avg({ role: "support" }), "support").map((g) => g.id);
    expect(ids).not.toContain("csMin");
    expect(ids).not.toContain("dmgMin");
    expect(ids).toContain("visionMin");
  });
});

describe("suggest", () => {
  it("une chose, et jusqu'à 3 autres au choix", () => {
    const s = suggest(compare(many(10, () => ({ deaths: 9 })), avg(), "mid"))!;
    expect(s.main.id).toBe("deaths");
    expect(s.others.length).toBe(3);
    expect(s.others.map((g) => g.id)).not.toContain("deaths");
  });
  it("rien quand aucun écart net", () => {
    expect(suggest(compare(many(10, () => ({ deaths: 3, cs: 240, damage: 25000, vision: { score: 30, placed: 8, control: 1, destroyed: 2 } })), avg(), "mid"))).toBeNull();
  });
});

describe("suivi", () => {
  beforeEach(() => localStorage.clear());
  const focus: Focus = { id: "deaths", championId: 103, championName: "Ahri", role: "mid", since: 3, baseline: 8, reference: 5 };

  it("ne compte que les parties suivantes, même champion et même rôle, en solo", () => {
    const games = [game(2, { deaths: 1 }), game(3, { deaths: 1 }), game(4, { deaths: 6 }), game(5, { deaths: 4 }), game(6, { championId: 1 }), game(7, { role: "top" }), game(8, { queueId: 440 })];
    expect(followUp(games, focus)).toEqual({ games: 2, mean: 5, values: [6, 4] });
    expect(followUp([], focus)).toEqual({ games: 0, mean: null, values: [] });
  });

  it("est gardé par compte et s'efface", () => {
    writeFocus("A#1", focus);
    expect(readFocus("a#1")).toEqual(focus);
    expect(readFocus("b#2")).toBeNull();
    writeFocus("A#1", null);
    expect(readFocus("A#1")).toBeNull();
    localStorage.setItem("hpl.focus", "{oops");
    expect(readFocus("A#1")).toBeNull();
  });
});
