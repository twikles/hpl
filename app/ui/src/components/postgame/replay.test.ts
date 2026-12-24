import { describe, expect, it } from "vitest";
import { cluster, endOf, group, inventory, layout, lastMinute, minuteAt, spread } from "./replay";

const apart = (points: { x: number; y: number }[], sizes: number[]) => {
  for (let i = 0; i < points.length; i += 1) {
    const r = sizes[i]! / 2;
    expect(points[i]!.x).toBeGreaterThanOrEqual(r - 1e-6);
    expect(points[i]!.x).toBeLessThanOrEqual(100 - r + 1e-6);
    expect(points[i]!.y).toBeGreaterThanOrEqual(r - 1e-6);
    expect(points[i]!.y).toBeLessThanOrEqual(100 - r + 1e-6);
    for (let j = i + 1; j < points.length; j += 1) expect(Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y)).toBeGreaterThanOrEqual((sizes[i]! + sizes[j]!) / 2);
  }
};

describe("placement sur la carte", () => {
  it.each([[50, 50], [0, 0], [100, 100], [0, 100], [99, 1]])("dix pions au même point (%d, %d) ne se recouvrent pas et restent sur la carte", (x, y) => {
    const sizes = [8, ...Array.from({ length: 9 }, () => 6.4)];
    const placed = layout(sizes.map((size) => ({ x, y, size })));
    apart(placed, sizes);
    for (const p of placed) expect(Math.hypot(p.x - x, p.y - y)).toBeLessThan(30);
  });

  it("un pion seul reste à sa place ; pions, croix et objectifs réunis ne se recouvrent pas", () => {
    expect(layout([{ x: 20, y: 70, size: 6 }])).toEqual([{ x: 20, y: 70 }]);
    const sizes = [...Array.from({ length: 10 }, () => 6.4), ...Array.from({ length: 6 }, () => 3.6), 5];
    apart(layout(sizes.map((size, i) => ({ x: 40 + (i % 3), y: 40, size }))), sizes);
  });

  it("regroupe les lieux trop proches en gardant le compte", () => {
    const found = cluster([{ x: 10, y: 10 }, { x: 11, y: 10 }, { x: 13, y: 11 }, { x: 80, y: 80 }], 6);
    expect(found.map((c) => c.items.length).sort()).toEqual([1, 3]);
    const many = cluster(Array.from({ length: 60 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 61) % 100 })), 6);
    apart(many, many.map(() => 6));
    expect(many.reduce((n, c) => n + c.items.length, 0)).toBe(60);
  });
});

describe("barre de temps", () => {
  it("écarte les moments proches sans sortir de la barre", () => {
    expect(spread([20, 60], 4)).toEqual([20, 60]);
    const close = spread([50, 51, 52, 99.5], 4);
    for (let i = 1; i < close.length; i += 1) expect(close[i]! - close[i - 1]!).toBeGreaterThanOrEqual(4 - 1e-9);
    expect(Math.max(...close)).toBeLessThanOrEqual(100);
    expect(Math.min(...close)).toBeGreaterThanOrEqual(0);
  });

  it("réunit les repères trop serrés en un seul", () => {
    const marks = group([{ at: 10 }, { at: 10.4 }, { at: 10.9 }, { at: 40 }], (m) => m.at, 1.2);
    expect(marks.map((m) => [m.at, m.items.length])).toEqual([[10, 3], [40, 1]]);
  });
});

describe("instant choisi", () => {
  it("prend la minute la plus proche, bornée à la partie", () => {
    expect([minuteAt(370_000, 29), minuteAt(-5, 29), minuteAt(9_000_000, 29)]).toEqual([6, 0, 28]);
  });

  it("la dernière image est à la fin réelle de la partie, pas une minute plus loin", () => {
    expect([endOf(29, 1650), endOf(29, 2000), minuteAt(1_650_000, 29, 1_650_000), minuteAt(1_600_000, 29, 1_650_000)]).toEqual([1_650_000, 1_680_000, 28, 27]);
  });

  it("ignore les consommables et ne garde qu'un bijou", () => {
    const events = [3340, 2003, 2055, 1001, 3364].map((itemId, i) => ({ atMs: i, itemId, sold: false }));
    expect(inventory(events, 10, {})).toEqual([1001, 3364]);
  });

  it("garde les événements de la dernière minute, instant compris", () => {
    const all = [{ atMs: 300_000 }, { atMs: 300_001 }, { atMs: 360_000 }, { atMs: 360_001 }];
    expect(lastMinute(all, 360_000).map((e) => e.atMs)).toEqual([300_001, 360_000]);
  });

  it("donne les objets à cet instant : ventes retirées, composants fondus dans l'objet fini", () => {
    const events = [
      { atMs: 1_000, itemId: 1001, sold: false },
      { atMs: 2_000, itemId: 1027, sold: false },
      { atMs: 3_000, itemId: 1027, sold: false },
      { atMs: 4_000, itemId: 3000, sold: false },
      { atMs: 5_000, itemId: 1001, sold: true },
      { atMs: 9_000, itemId: 1058, sold: false },
    ];
    const from = { 3000: [2000, 1027], 2000: [1027] };
    expect(inventory(events, 3_500, from)).toEqual([1001, 1027, 1027]);
    expect(inventory(events, 6_000, from)).toEqual([3000]);
    expect(inventory(events, 9_000, from)).toEqual([3000, 1058]);
  });
});
