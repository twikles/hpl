import { describe, expect, it } from "vitest";
import { ME_PUUID } from "../../fixtures";
import { compare, lensGames, measure, rankRange, windows , headline } from "./metrics";
import { lensMatch } from "./test-matches";

const games = (n: number) => Array.from({ length: n }, (_, i) => lensMatch(i));

describe("Lens : fenêtres", () => {
  it("les N dernières et les N précédentes, disjointes", () => {
    const { current, previous } = windows(lensGames(games(25), [], ME_PUUID), 10);
    expect(current.map((g) => g.matchId)).toEqual(games(10).map((m) => m.matchId));
    expect(previous.map((g) => g.matchId)).toEqual(games(20).slice(10).map((m) => m.matchId));
  });

  it("les remakes ne comptent ni d'un côté ni de l'autre", () => {
    const all = games(12);
    all[1] = lensMatch(1, { remake: true });
    const { current, previous } = windows(lensGames(all, [], ME_PUUID), 10);
    expect(current).toHaveLength(10);
    expect(current.map((g) => g.matchId)).not.toContain(all[1]!.matchId);
    expect(previous).toHaveLength(1);
  });
});

describe("Lens : mesures", () => {
  it("un taux par minute divise les totaux, avec le nombre de parties qui ont la donnée", () => {
    const list = lensGames([lensMatch(0, { durationS: 600, me: { cs: 100 } }), lensMatch(1, { durationS: 1800, me: { cs: 100 } })], [], ME_PUUID);
    expect(measure("csMin", list)).toEqual({ value: 5, games: 2 });
  });

  it("vision à zéro pour les dix : donnée absente, pas un zéro", () => {
    const list = lensGames([lensMatch(0, { noVision: true })], [], ME_PUUID);
    expect(measure("visionMin", list)).toEqual({ value: null, games: 0 });
  });

  const ADDED = ["objMin", "turretMin", "turrets", "dragons", "barons", "takenMin", "mitigatedMin", "visionMin", "placed", "control", "destroyed"] as const;

  it.each(ADDED)("résumé ancien : %s ne le compte pas", (id) => {
    const list = lensGames([lensMatch(0), lensMatch(1, { old: true })], [], ME_PUUID);
    expect(measure(id, list).games).toBe(1);
    expect(measure("csMin", list).games).toBe(2);
  });

  it("un vrai zéro reste compté", () => {
    const list = lensGames([lensMatch(0, { me: { dragons: 0, turretDamage: 0, damageTaken: 0 } })], [], ME_PUUID);
    expect(measure("dragons", list)).toEqual({ value: 0, games: 1 });
    expect(measure("turretMin", list)).toEqual({ value: 0, games: 1 });
    expect(measure("takenMin", list)).toEqual({ value: 0, games: 1 });
  });

  it("temps passé mort absent des parties sans détail", () => {
    const list = lensGames([lensMatch(0, { me: { extras: null } })], [], ME_PUUID);
    expect(measure("timeDead", list).value).toBeNull();
  });
});

describe("Lens : tranche du rang", () => {
  // Même table que `TierRange::for_own_tier` côté Rust.
  it.each([
    ["IRON", "ALL", "SILVER"],
    ["BRONZE", "ALL", "SILVER"],
    ["SILVER", "SILVER", "GOLD"],
    ["GOLD", "GOLD", "PLATINUM"],
    ["PLATINUM", "PLATINUM", "EMERALD"],
    ["EMERALD", "EMERALD", "DIAMOND"],
    ["DIAMOND", "DIAMOND", null],
    ["MASTER", "MASTER", null],
    ["CHALLENGER", "MASTER", null],
  ])("%s", (tier, min, max) => {
    expect(rankRange(tier)).toEqual({ min, max });
  });
});

describe("Lens : parties de la Faille", () => {
  it("ARAM et autres modes écartés", () => {
    const list = lensGames([lensMatch(0), lensMatch(1, { queueId: 450 }), lensMatch(2, { queueId: 1700 }), lensMatch(3, { queueId: 480 })], [], ME_PUUID);
    expect(list.map((g) => g.matchId)).toEqual(["EUW1_L0", "EUW1_L3"]);
  });
});

describe("Lens : un écart dépasse-t-il la variation habituelle ?", () => {
  const deaths = (values: number[]) => lensGames(values.map((v, i) => lensMatch(i, { me: { deaths: v } })), [], ME_PUUID);
  const many = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));

  it("écart nul : non", () => {
    expect(compare("deaths", deaths(many(10, () => 4)), deaths(many(10, () => 4)))?.clear).toBe(false);
  });

  it("écart bruité : non", () => {
    expect(compare("deaths", deaths(many(10, (i) => 2 + (i % 2) * 6)), deaths(many(10, (i) => 3 + (i % 2) * 6)))?.clear).toBe(false);
  });

  it("écart net : oui, avec son sens", () => {
    const c = compare("deaths", deaths(many(10, (i) => 2 + (i % 2))), deaths(many(10, (i) => 6 + (i % 2))))!;
    expect(c.clear).toBe(true);
    expect(c.gap).toBeCloseTo(-4);
  });

  it("face à une moyenne fixe, seule la variation du joueur compte", () => {
    // 5 ± 3 : erreur type 1, il faut plus de 2 d'écart.
    const games = deaths(many(10, (i) => 2 + (i % 2) * 6));
    expect(compare("deaths", games, 6.5)?.clear).toBe(false);
    expect(compare("deaths", games, 7.5)?.clear).toBe(true);
  });

  it("un ratio se juge sur les totaux : num − R·dén", () => {
    // Deux parties : 100 sbires en 10 min, 100 en 30 min ; 5 par minute.
    const games = lensGames([lensMatch(0, { durationS: 600, me: { cs: 100 } }), lensMatch(1, { durationS: 1800, me: { cs: 100 } })], [], ME_PUUID);
    // r = ±50, erreur type = √(5000·2) / 40 = 2,5.
    expect(compare("csMin", games, 10.1)?.clear).toBe(true);
    expect(compare("csMin", games, 9.9)?.clear).toBe(false);
  });

  it("une seule partie : rien à dire", () => {
    expect(compare("deaths", deaths([2]), 9)?.clear).toBe(false);
  });
});

it("la phrase de tête demande trois erreurs types, pas deux", () => {
  const at = (strength: number) => ({ now: 1, base: 0, gap: 1, clear: strength > 0, strength });
  expect(headline(at(1.4))).toBe(false); // 2,8 erreurs types : marqué sur sa ligne, pas mis en avant
  expect(headline(at(1.6))).toBe(true);
  expect(headline(at(0))).toBe(false);
});
