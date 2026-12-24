// Calculs de la relecture sur la carte : instant choisi, placement sans recouvrement.
import type { ItemEvent } from "../../generated/ItemEvent";

export const MINUTE = 60_000;
/** Étendue des positions de la Faille en match-v5. */
const MAP_X = 14870;
const MAP_Y = 14980;

export interface Point {
  x: number;
  y: number;
}

/** Position match-v5 en % de la carte (le haut de l'écran est le haut de la Faille). */
export const onMap = (x: number, y: number): Point => ({ x: (x / MAP_X) * 100, y: (1 - y / MAP_Y) * 100 });

/** La dernière image de la chronologie est celle de la fin, pas d'une minute pleine. */
export const endOf = (count: number, durationS: number) => Math.min(Math.max(0, count - 1) * MINUTE, durationS * 1000);

/** Image de la chronologie la plus proche d'un instant. */
export const minuteAt = (atMs: number, count: number, endMs = Infinity) => (atMs >= endMs ? count - 1 : Math.max(0, Math.min(count - 1, Math.round(atMs / MINUTE))));

export const lastMinute = <T extends { atMs: number }>(events: readonly T[], atMs: number): T[] => events.filter((e) => e.atMs > atMs - MINUTE && atMs >= e.atMs);

/** Consommables (Data Dragon) : bus ou posés sans que la chronologie le dise. */
const CONSUMABLES = new Set([2003, 2010, 2031, 2033, 2052, 2055, 2138, 2139, 2140, 2150, 2151, 2152]);
/** Bijoux : un seul à la fois, l'échange ne passe pas par une vente. */
const TRINKETS = new Set([3330, 3340, 3363, 3364]);

/** Objets à un instant, d'après les achats et ventes ; un achat consomme ses composants. */
export function inventory(events: readonly ItemEvent[], atMs: number, from: Readonly<Record<number, number[]>>): number[] {
  const held: number[] = [];
  const consume = (id: number, depth: number) => {
    for (const part of from[id] ?? []) {
      const i = held.indexOf(part);
      if (i >= 0) held.splice(i, 1);
      else if (4 > depth) consume(part, depth + 1);
    }
  };
  for (const e of events) {
    if (e.atMs > atMs) break;
    if (CONSUMABLES.has(e.itemId)) continue;
    if (e.sold) {
      const i = held.lastIndexOf(e.itemId);
      if (i >= 0) held.splice(i, 1);
    } else {
      consume(e.itemId, 0);
      const worn = TRINKETS.has(e.itemId) ? held.findIndex((id) => TRINKETS.has(id)) : -1;
      if (worn >= 0) held.splice(worn, 1);
      held.push(e.itemId);
    }
  }
  return held;
}

/** Écart minimal entre deux ronds, en % de la carte (les pions adverses ont des coins). */
const GAP = 0.8;

/**
 * Place des ronds (diamètre `size` en % de la carte) sans recouvrement : chacun,
 * dans l'ordre donné, prend la place libre la plus proche de sa vraie position.
 */
export function layout(items: readonly (Point & { size: number })[]): Point[] {
  const placed: (Point & { size: number })[] = [];
  for (const item of items) {
    const r = item.size / 2;
    const inside = (v: number) => Math.max(r, Math.min(100 - r, v));
    const free = (p: Point) => placed.every((o) => Math.hypot(p.x - o.x, p.y - o.y) >= r + o.size / 2 + GAP);
    let spot = { x: inside(item.x), y: inside(item.y) };
    search: for (let ring = 1; !free(spot) && 80 > ring; ring += 1) {
      const radius = ring * 0.8;
      const steps = Math.max(8, Math.ceil(radius * 5));
      for (let k = 0; steps > k; k += 1) {
        const angle = (k / steps) * 2 * Math.PI - Math.PI / 2;
        const next = { x: inside(item.x + radius * Math.cos(angle)), y: inside(item.y + radius * Math.sin(angle)) };
        if (free(next)) {
          spot = next;
          break search;
        }
      }
    }
    placed.push({ ...spot, size: item.size });
  }
  return placed.map(({ x, y }) => ({ x, y }));
}

/** Réunit les lieux à moins de `size` % les uns des autres, au centre du groupe. */
export function cluster<T extends Point>(points: readonly T[], size: number): (Point & { items: T[] })[] {
  const inside = (v: number) => Math.max(size / 2, Math.min(100 - size / 2, v));
  const groups = points.map((p) => ({ x: inside(p.x), y: inside(p.y), items: [p] }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; groups.length > i; i += 1) {
      for (let j = groups.length - 1; j > i; j -= 1) {
        const a = groups[i]!;
        const b = groups[j]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) >= size + GAP) continue;
        const n = a.items.length + b.items.length;
        a.x = (a.x * a.items.length + b.x * b.items.length) / n;
        a.y = (a.y * a.items.length + b.y * b.items.length) / n;
        a.items.push(...b.items);
        groups.splice(j, 1);
        merged = true;
      }
    }
  }
  return groups;
}

/** Positions croissantes (0 à 100) écartées d'au moins `gap`. */
export function spread(positions: readonly number[], gap: number): number[] {
  const out = [...positions];
  for (let i = 1; out.length > i; i += 1) out[i] = Math.max(out[i]!, out[i - 1]! + gap);
  for (let i = out.length - 1; i >= 0; i -= 1) out[i] = Math.max(0, Math.min(out[i]!, i === out.length - 1 ? 100 : out[i + 1]! - gap));
  return out;
}

/** Repères d'une barre : ceux à moins de `gap` du premier du groupe le rejoignent. */
export function group<T>(items: readonly T[], position: (item: T) => number, gap: number): { at: number; items: T[] }[] {
  const out: { at: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => position(a) - position(b))) {
    const last = out[out.length - 1];
    if (last && gap > position(item) - last.at) last.items.push(item);
    else out.push({ at: position(item), items: [item] });
  }
  return out;
}

/** En % de la carte : au-delà, le pion du tueur n'est pas là où il a tué (position à la minute). */
const SHOT_MAX = 18;

/** Faut-il relier le tueur à la mort ? */
export const shotShown = (from: Point | undefined, to: Point): boolean => from !== undefined && SHOT_MAX >= Math.hypot(from.x - to.x, from.y - to.y);
