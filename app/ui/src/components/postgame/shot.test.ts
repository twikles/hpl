import { describe, expect, it } from "vitest";
import { shotShown } from "./replay";

// Un tueur placé « à la minute près » peut être à l'autre bout de la carte : le trait mentirait.
describe("trait tueur vers victime", () => {
  it("n'est tracé que si le tueur est près du lieu de la mort", () => {
    expect(shotShown({ x: 40, y: 40 }, { x: 46, y: 44 })).toBe(true);
    expect(shotShown({ x: 10, y: 10 }, { x: 80, y: 70 })).toBe(false);
    expect(shotShown(undefined, { x: 80, y: 70 })).toBe(false);
  });
});
