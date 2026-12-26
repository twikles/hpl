import { describe, expect, it } from "vitest";
import { tierEntry } from "../../fixtures";
import { buildRows, fold, roleShares, sortRows } from "./format";

const NAMES: Record<number, string> = { 1: "Évelynn", 2: "Cho'Gath", 3: "Ahri" };
const nameOf = (id: number) => NAMES[id] ?? `#${id}`;
const entries = [
  tierEntry(1, "jungle", { score: 0.9 }),
  tierEntry(2, "top", { score: 0.8 }),
  tierEntry(3, "mid", { score: 0.7 }),
];

describe("recherche sans accents", () => {
  it("fold retire accents et casse", () => {
    expect(fold("Évelynn")).toBe("evelynn");
    expect(fold("ÉVELYNN")).toBe("evelynn");
  });
  it("« evelynn » trouve Évelynn, « cho'gath » trouve Cho'Gath", () => {
    const find = (q: string) => buildRows({ entries, role: null, query: q, nameOf }).map((r) => r.name);
    expect(find("evelynn")).toEqual(["Évelynn"]);
    expect(find("CHO'GATH")).toEqual(["Cho'Gath"]);
    expect(find("éve")).toEqual(["Évelynn"]);
    expect(find("zzz")).toEqual([]);
  });
});

describe("% de voie", () => {
  it("part des parties du champion ; aucune valeur si le champion a 0 partie", () => {
    const s = roleShares([
      tierEntry(1, "mid", { games: 300 }),
      tierEntry(1, "top", { games: 100 }),
      tierEntry(9, "adc", { games: 0 }),
    ]);
    expect(s.get("1:mid")).toBeCloseTo(0.75);
    expect(s.get("1:top")).toBeCloseTo(0.25);
    expect(s.has("9:adc")).toBe(false);
  });
});

describe("tri", () => {
  it("toutes voies : le tier d'abord, le score ensuite (il ne se compare que dans une voie)", () => {
    const rows = buildRows({
      entries: [
        tierEntry(1, "jungle", { score: 0.9, grade: "S" }),
        tierEntry(2, "top", { score: 0.7, grade: "S+" }),
        tierEntry(3, "mid", { score: 0.8, grade: "S+" }),
        tierEntry(4, "mid", { score: 0.95, grade: "B" }),
      ],
      role: null,
      query: "",
      nameOf,
    });
    expect(rows.map((r) => r.entry.championId)).toEqual([3, 2, 1, 4]);
    expect(sortRows(rows, "grade", "desc").map((r) => r.entry.championId)).toEqual([3, 2, 1, 4]);
    expect(sortRows(rows, "grade", "asc").map((r) => r.entry.championId)).toEqual([4, 1, 2, 3]);
  });

  it("égalité : ordre du rang conservé dans les deux sens", () => {
    const rows = buildRows({
      entries: [
        tierEntry(1, "top", { score: 0.9, winRate: 0.5 }),
        tierEntry(2, "top", { score: 0.8, winRate: 0.5 }),
        tierEntry(3, "top", { score: 0.7, winRate: 0.5 }),
      ],
      role: null,
      query: "",
      nameOf,
    });
    expect(sortRows(rows, "winRate", "desc").map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(sortRows(rows, "winRate", "asc").map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});
