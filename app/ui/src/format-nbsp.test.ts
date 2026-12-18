import { describe, expect, it } from "vitest";
import { count, pct } from "./format";
import { duration, kdaAverage, kdaRatio, thousands } from "./profile-format";

// Espaces exacts (pas de normalisation) : fine insécable U+202F entre les
// milliers, insécable U+00A0 avant « % » (ICU récent, Node 22).
describe("espaces insécables", () => {
  it("sépare les milliers par une fine insécable U+202F", () => {
    expect(count(18402)).toBe("18\u202f402");
    expect(count(1234567)).toBe("1\u202f234\u202f567");
    expect(count(999)).toBe("999");
  });

  it("place une insécable U+00A0 avant le pourcentage", () => {
    expect(pct(0.524)).toBe("52,4\u00a0%");
    expect(pct(0.06)).toBe("6,0\u00a0%");
  });

  it("n'emploie jamais d'espace ordinaire dans un nombre", () => {
    for (const s of [count(18402), count(1234567), pct(0.524)]) expect(s).not.toContain(" ");
  });

  it("thousands colle le k au nombre avec une insécable U+00A0", () => {
    expect(thousands(14320)).toBe("14,3\u00a0k");
    expect(thousands(950)).toBe("950");
  });

  it("durée et KDA : sans espace insécable à tort, séparateurs exacts", () => {
    expect(duration(1835)).toBe("30:35");
    expect(kdaRatio(7, 2, 9)).toBe("8,00");
    expect(kdaAverage(78, 35, 89, 10)).toBe("7,8 / 3,5 / 8,9");
    expect(kdaRatio(3, 0, 1)).not.toMatch(/[\u00a0\u202f]/);
  });
});
