import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory, withScores } from "../../fixtures";
import { championTable, playedWith, records } from "./profile-data";

const page = () => withScores(sampleHistory(0, ME_PUUID));
const mine = () => page().matches.filter((m) => !m.remake);

describe("joué avec", () => {
  it("coéquipiers revus au moins deux fois, les plus fréquents d'abord", () => {
    const [a, b] = mine();
    const found = playedWith([a!, { ...a!, matchId: "again" }, b!], ME_PUUID);
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(5);
    expect(found.every((p) => p.games >= 2 && p.wins <= p.games && p.puuid !== ME_PUUID)).toBe(true);
    expect([...found].sort((a, b) => b.games - a.games || b.wins - a.wins)).toEqual(found);
  });

  it("ni les adversaires ni les parties annulées", () => {
    const [a] = mine();
    const me = a!.participants.find((p) => p.puuid === ME_PUUID)!;
    const enemy = a!.participants.find((p) => p.teamId !== me.teamId)!;
    expect(playedWith([a!, { ...a!, matchId: "x" }], ME_PUUID).map((p) => p.puuid)).not.toContain(enemy.puuid);
    expect(playedWith([{ ...a!, remake: true }, { ...a!, matchId: "x", remake: true }], ME_PUUID)).toEqual([]);
  });
});

describe("records", () => {
  it("meilleure valeur et la partie où elle a été faite", () => {
    const h = page();
    const list = records(mine(), h.scores, ME_PUUID);
    const kills = list.find((r) => r.id === "kills")!;
    const max = Math.max(...mine().map((m) => m.participants.find((p) => p.puuid === ME_PUUID)!.kills));
    expect(kills.value).toBe(max);
    expect(kills.match.participants.find((p) => p.puuid === ME_PUUID)!.kills).toBe(max);
    expect(list.map((r) => r.id)).toEqual(["score", "kills", "damage", "csMin", "vision"]);
  });

  it("sans note ni vision connue : le record est omis, jamais 0", () => {
    const old = mine().map((m) => ({
      ...m,
      participants: m.participants.map((p) => ({ ...p, visionScore: 0, wardsPlaced: 0, damageTaken: 0, healing: 0, perks: [], primaryStyle: 0 })),
    }));
    expect(records(old, undefined, ME_PUUID).map((r) => r.id)).toEqual(["kills", "damage", "csMin"]);
    expect(records([], undefined, ME_PUUID)).toEqual([]);
  });
});

describe("tableau des champions", () => {
  it("totaux puis champions, les plus joués d'abord, 5 derniers résultats", () => {
    const h = page();
    const table = championTable(mine(), h.scores, ME_PUUID);
    expect(table.all.games).toBe(mine().length);
    expect(table.rows.reduce((n, r) => n + r.games, 0)).toBe(mine().length);
    expect(table.rows.reduce((n, r) => n + r.wins, 0)).toBe(table.all.wins);
    expect(table.rows.map((r) => r.games)).toEqual([...table.rows.map((r) => r.games)].sort((a, b) => b - a));
    expect(table.rows[0]!.last.length).toBeLessThanOrEqual(5);
    expect(table.rows[0]!.score).toBeGreaterThan(0);
    expect(championTable(mine(), undefined, ME_PUUID).all.score).toBeNull();
  });
});
