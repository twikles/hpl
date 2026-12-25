import { initials } from "./format";
import { describe, expect, it } from "vitest";
import { BRACKET_OPTIONS, bracketTag, completeSkillPath, count, nameOr, pct } from "./format";
import type { Skill } from "./generated/Skill";

describe("completeSkillPath", () => {
  it("matches the Rust literal", () => {
    const prefix = [..."QWEQQRQEQER"] as Skill[];
    expect(completeSkillPath(prefix, ["Q", "E", "W"]).join("")).toBe("QWEQQRQEQEREEWWRWW");
  });

  it("fills an empty prefix with R at 6/11/16 and 5 points max", () => {
    const p = completeSkillPath([], ["Q", "W", "E"]);
    expect(p).toHaveLength(18);
    expect([p[5], p[10], p[15]]).toEqual(["R", "R", "R"]);
    expect(p.filter((s) => s === "Q")).toHaveLength(5);
  });
});

describe("number formatting (fr-FR)", () => {
  const norm = (s: string) => s.replace(/\s/g, " ");
  it("formats percentages and counts", () => {
    expect(norm(pct(0.524))).toBe("52,4 %");
    expect(norm(pct(0.06))).toBe("6,0 %");
    expect(norm(count(18402))).toBe("18 402");
  });
});

describe("nameOr", () => {
  it("falls back to a generic label", () => {
    expect(nameOr({ 1: "Un" }, 1)).toBe("Un");
    expect(nameOr({}, 8112)).toBe("Inconnu");
    expect(nameOr(undefined, 7)).toBe("Inconnu");
  });
});

describe("tranches de rang", () => {
  it("lists the 7 brackets with French labels, widest first", () => {
    expect(BRACKET_OPTIONS.map((o) => o.label)).toEqual([
      "Tous",
      "Argent+",
      "Or+",
      "Platine+",
      "Émeraude+",
      "Diamant+",
      "Maître+",
    ]);
    expect(BRACKET_OPTIONS.map((o) => o.value)).toEqual([
      "ALL",
      "SILVER",
      "GOLD",
      "PLATINUM",
      "EMERALD",
      "DIAMOND",
      "MASTER",
    ]);
  });

  it("header tag is lowercase", () => {
    expect(bracketTag("GOLD")).toBe("or+");
    expect(bracketTag("EMERALD")).toBe("émeraude+");
    expect(bracketTag("ALL")).toBe("tous");
    expect(bracketTag("DIAMOND", null)).toBe("diamant+");
  });

  it("bracketTag shows a bounded range (Auto) as min–max", () => {
    expect(bracketTag("SILVER", "GOLD")).toBe("argent–or");
    expect(bracketTag("ALL", "SILVER")).toBe("fer–argent");
    expect(bracketTag("EMERALD", "DIAMOND")).toBe("émeraude–diamant");
  });
});

it("initiales : un caractère hors du plan de base n'est pas coupé en deux", () => {
  expect(initials("𠮷野 家")).toBe("𠮷家");
});
