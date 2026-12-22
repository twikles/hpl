import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory, sampleMatch } from "../../fixtures";
import { filterGroups, hasExtended, killParticipation, sideTotals, statGroups } from "./match-data";

const m = () => sampleMatch(0, 1_000_000_000_000);
const row = (groups: ReturnType<typeof statGroups>, id: string) => groups.flatMap((g) => g.rows).find((r) => r.id === id)!;

describe("données du détail d'une partie", () => {
  it("totaux par équipe", () => {
    const match = m();
    const blue = match.participants.filter((p) => p.teamId === 100);
    const t = sideTotals(match, 100);
    expect(t.kills).toBe(blue.reduce((n, p) => n + p.kills, 0));
    expect(t.gold).toBe(blue.reduce((n, p) => n + p.gold, 0));
    expect(t.damage).toBe(blue.reduce((n, p) => n + p.damage, 0));
    expect(t.vision).toBe(blue.reduce((n, p) => n + p.visionScore, 0));
  });

  it("vision inconnue sur une partie ancienne : null, jamais 0", () => {
    const match = m();
    Object.assign(match.participants[0]!, {
      perks: [], primaryStyle: 0, visionScore: 0, wardsPlaced: 0, damageTaken: 0, healing: 0,
    });
    expect(hasExtended(match.participants[0]!)).toBe(false);
    expect(sideTotals(match, 100).vision).toBeNull();
  });

  it("participation aux éliminations de l'équipe", () => {
    const match = m();
    const me = match.participants.find((p) => p.puuid === ME_PUUID)!;
    const kills = sideTotals(match, me.teamId).kills;
    expect(killParticipation(me, match)).toBeCloseTo((me.kills + me.assists) / kills);
  });

  it("toutes les stats, dix colonnes (bleu puis rouge), meilleure valeur marquée", () => {
    const match = m();
    const groups = statGroups(match);
    const rows = groups.flatMap((g) => g.rows);
    expect(rows.length).toBeGreaterThanOrEqual(35);
    expect(rows.every((r) => r.values.length === 10 && r.best.length === 10)).toBe(true);
    const gold = row(groups, "gold");
    const max = Math.max(...match.participants.map((p) => p.gold));
    expect(gold.best.filter(Boolean)).toHaveLength(match.participants.filter((p) => p.gold === max).length);
    // Les morts : le moins est le mieux.
    const min = Math.min(...match.participants.map((p) => p.deaths));
    const order = [...match.participants].sort((a, b) => a.teamId - b.teamId);
    expect(row(groups, "deaths").best).toEqual(order.map((p) => p.deaths === min));
    // Aucune « meilleure » valeur quand tout le monde est à zéro.
    expect(row(groups, "pentas").best.some(Boolean)).toBe(false);
  });

  it("recherche sur le nom de la stat ou de la catégorie, sans accents", () => {
    const groups = statGroups(m());
    const byName = filterGroups(groups, "degats subis");
    expect(byName.flatMap((g) => g.rows).map((r) => r.id)).toContain("damageTaken");
    expect(byName.flatMap((g) => g.rows).map((r) => r.id)).not.toContain("gold");
    const byGroup = filterGroups(groups, "vision");
    expect(byGroup.find((g) => g.id === "vision")!.rows.length).toBeGreaterThanOrEqual(4);
    expect(filterGroups(groups, "zzzz")).toEqual([]);
  });
});

describe("champs étendus", () => {
  it("un ancien corps de partie affiche des tirets, jamais 0 ni « Non »", () => {
    const match = m();
    const legacy = {
      visionScore: 0, wardsPlaced: 0, wardsKilled: 0, controlWardsPlaced: 0, damageTaken: 0, healing: 0,
      primaryStyle: 0, perks: [],
    };
    match.participants.forEach((p) => Object.assign(p, legacy));
    const groups = statGroups(match);
    for (const id of ["visionScore", "pentas", "firstBlood", "dragons", "vpm"]) {
      expect(row(groups, id).values).toEqual(Array(10).fill("—"));
      expect(row(groups, id).best.some(Boolean)).toBe(false);
    }
  });

  it("un vrai zéro reste un zéro quand le corps contient les champs", () => {
    expect(row(statGroups(m()), "pentas").values).toEqual(Array(10).fill("0"));
    expect(row(statGroups(m()), "firstBlood").values).toEqual(Array(10).fill("Non"));
  });
});

describe("série d'éliminations", () => {
  it("la série vient de la série sans mourir, pas du multi-kill ; inconnue : un tiret", () => {
    const match = sampleHistory(0, "puuid-me").matches[0]!;
    match.participants.forEach((p, i) => {
      p.largestMultiKill = 2;
      p.largestKillingSpree = i === 0 ? 13 : null;
    });
    const rows = statGroups(match).flatMap((g) => g.rows);
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row("largestSpree").values.slice(0, 2)).toEqual(["13", "—"]);
    expect(row("largestMulti").values[0]).toBe("2");
  });
});
