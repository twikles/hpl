import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory, sampleTimeline } from "../../fixtures";
import type { KillEvent } from "../../generated/KillEvent";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { ObjectiveEvent } from "../../generated/ObjectiveEvent";
import { takeaway, whyItMattered, type Game } from "./coach";
import type { Moment } from "./moments";

const match = sampleHistory(0, ME_PUUID).matches[0]!;
const me = match.participants.findIndex((p) => p.puuid === ME_PUUID);
const team = match.participants[me]!.teamId;
const foe = match.participants.findIndex((p) => p.teamId !== team && p.role === match.participants[me]!.role);
const enemies = match.participants.flatMap((p, i) => (p.teamId !== team ? [i] : []));

const ten = <T>(f: (i: number) => T) => Array.from({ length: 10 }, (_, i) => f(i));
const flat = (per: (i: number) => number) => ten((i) => Array.from({ length: 31 }, (_, m) => m * per(i)));
function game(over: { kills?: KillEvent[]; objectives?: ObjectiveEvent[]; wards?: number[][]; gold?: number[][]; cs?: number[][]; damage?: number[][]; role?: string } = {}): Game {
  const data: MatchTimeline = {
    ...sampleTimeline(),
    gold: over.gold ?? flat(() => 400),
    cs: over.cs ?? flat(() => 6),
    damage: over.damage ?? flat(() => 500),
    events: { kills: over.kills ?? [], objectives: over.objectives ?? [], wards: over.wards ?? ten(() => []), positions: ten(() => Array.from({ length: 31 }, (): [number, number] => [7400, 7400])) },
  };
  const participants = match.participants.map((p, i) => (!over.role ? p : i === me || i === foe ? { ...p, role: over.role as never } : p.role === over.role ? { ...p, role: null } : p));
  return { match: { ...match, durationS: 1800, participants }, data, me };
}
const death = (atMs: number, assists: number[] = []): KillEvent => ({ atMs, killer: foe, victim: me, assists, x: 7400, y: 7400 });
const moment = (over: Partial<Moment>): Moment => ({ atMs: 370_000, kind: "blindDeath", good: false, x: 5000, y: 10_000, pins: [], myZone: null, killer: foe, sinceWardS: null, ...over });
/** Écart d'or : mon équipe perd `n` après la minute 6. */
const swing = (n: number) => ten((i) => Array.from({ length: 31 }, (_, m) => m * 400 + (i === enemies[0] && m > 6 ? n : 0)));

describe("pourquoi un moment a compté", () => {
  it("cite l'objectif qui suit et l'or perdu", () => {
    const g = game({ gold: swing(800), objectives: [{ atMs: 420_000, kind: "dragon", teamId: team === 100 ? 200 : 100, players: [], x: 0, y: 0 }] });
    expect(whyItMattered(g, moment({}))).toBe("50 s plus tard : Dragon pour l'équipe adverse. Dans les 3 minutes, ton équipe a perdu 800 or d'écart.");
  });
  it("ne dit rien quand les données ne montrent rien", () => {
    expect(whyItMattered(game(), moment({}))).toBeNull();
  });
});

describe("le conseil de la partie", () => {
  const enemy = team === 100 ? 200 : 100;
  const taken = (kind: "grubs" | "dragon" | "baron") => [1000, 1300].map((s) => ({ atMs: s * 1000, kind, teamId: enemy, players: [], x: 1000, y: 1000 }));

  it("les larves ne sont pas des objectifs manqués, et les morts avant 2:00 n'ont pas à être balisées", () => {
    const found = takeaway(game({ objectives: taken("grubs"), kills: [death(60_000), death(90_000), death(700_000)] }));
    expect(found?.text ?? "").not.toMatch(/objectifs|sans ward/);
  });
  it("sans balise : à partir de trois morts, et seulement si elles sont la majorité", () => {
    const said = (kills: number[], wards: number[] = []) => takeaway(game({ kills: kills.map((s) => death(s * 1000)), wards: ten(() => wards.map((s) => s * 1000)) }))?.text.includes("sans ward") ?? false;
    expect(said([700, 900])).toBe(false);
    expect(said([700, 900, 1100])).toBe(true);
    expect(said([700, 900, 1100, 1300, 1400, 1500, 1600], [1290, 1390, 1490, 1590])).toBe(false);
  });
  it("un seul, le plus utile : un axe de progrès passe avant le point fort", () => {
    const found = takeaway(game({ kills: [death(200_000), death(400_000), death(900_000)], objectives: taken("dragon"), cs: flat((i) => (i === me ? 9 : 6)) }));
    expect(found).toEqual({ text: "3 morts sans ward récente.", atMs: 200_000, good: false });
  });
  it("objectifs pris sans toi ; sans axe, le point fort ; rien quand rien ne ressort", () => {
    expect(takeaway(game({ objectives: taken("baron") }))).toMatchObject({ text: "2 objectifs adverses pris sans toi : rapproche-toi une minute avant.", good: false });
    expect(takeaway(game())).toMatchObject({ text: "Aucune mort avant 10 min.", good: true });
    expect(takeaway(game({ kills: [death(200_000)], wards: ten(() => [180_000]) }))).toBeNull();
  });
});
