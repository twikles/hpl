import { expect, test } from "vitest";

// Windows confond les noms qui ne diffèrent que par la casse : le build y échoue.
test("no two source modules differ only by letter case", () => {
  const files = Object.keys(import.meta.glob("./**/*.{ts,tsx}"));
  const names = files.map((f) => f.replace(/\.tsx?$/, "").toLowerCase());
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
});
