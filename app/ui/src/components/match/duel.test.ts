import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleAverages, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { duelGaps, duelRoles, laneVerdict, strengths } from "./duel";

/** Partie de 30 min : le joueur est au mid (place 2), son vis-à-vis à la place 7. */
function game(mine: Partial<MatchSummary["participants"][number]> = {}, foe: Partial<MatchSummary["participants"][number]> = {}): MatchSummary {
  const base = sampleHistory(0, ME_PUUID).matches[0]!;
  const roles = ["top", "jungle", "mid", "adc", "support"] as const;
  const participants = base.participants.map((p, i) => {
    const even = { ...p, puuid: `x${i}`, role: roles[i % 5]!, teamId: i < 5 ? 100 : 200, cs: 200, gold: 12000, damage: 20000, deaths: 5, visionScore: 30 };
    if (i === 2) return { ...even, puuid: ME_PUUID, ...mine };
    if (i === 7) return { ...even, ...foe };
    return even;
  });
  return { ...base, queueId: 420, remake: false, durationS: 1800, participants };
}

const minutes = (step: number[]) => step.map((s) => Array.from({ length: 31 }, (_, m) => m * s));
const timeline = (over: Partial<MatchTimeline> = {}): MatchTimeline => ({
  ...sampleTimeline(),
  gold: minutes([400, 400, 420, 400, 400, 400, 400, 380, 400, 400]),
  xp: minutes([500, 500, 520, 500, 500, 500, 500, 500, 500, 500]),
  cs: minutes([7, 7, 8, 7, 7, 7, 7, 6, 7, 7]),
  damage: minutes([600, 600, 700, 600, 600, 600, 600, 650, 600, 600]),
  ...over,
});

const row = (g: ReturnType<typeof duelGaps>, id: string) => g!.rows.find((r) => r.id === id)!;

describe("duel contre le vis-à-vis : écarts", () => {
  it("donne l'écart à 10 min, 15 min et à la fin, avec la courbe", () => {
    const gaps = duelGaps(game({ gold: 13000, cs: 230, damage: 25000 }), timeline(), ME_PUUID, "mid");
    expect(row(gaps, "gold")).toMatchObject({ at10: 400, at15: 600, end: 1000 });
    expect(row(gaps, "cs")).toMatchObject({ at10: 20, at15: 30, end: 30 });
    expect(row(gaps, "xp")).toMatchObject({ at10: 200, at15: 300, end: 600 });
    expect(row(gaps, "damage")).toMatchObject({ at10: 500, at15: 750, end: 5000 });
    expect(row(gaps, "gold").curve).toHaveLength(31);
    expect(gaps!.mine).toBe(2);
    expect(gaps!.foe).toBe(7);
  });

  it("sans chronologie, seules les valeurs de fin restent ; rien n'est inventé", () => {
    const gaps = duelGaps(game({ gold: 13000 }), null, ME_PUUID, "mid");
    expect(row(gaps, "gold")).toMatchObject({ at10: null, at15: null, end: 1000, curve: null });
    expect(row(gaps, "xp")).toMatchObject({ at10: null, at15: null, end: null, curve: null });
  });

  it("une chronologie gardée sans CS ni dégâts laisse ces minutes vides", () => {
    const gaps = duelGaps(game(), timeline({ cs: [], damage: undefined }), ME_PUUID, "mid");
    expect(row(gaps, "cs")).toMatchObject({ at10: null, at15: null, end: 0, curve: null });
    expect(row(gaps, "damage").curve).toBeNull();
    expect(row(gaps, "gold").curve).not.toBeNull();
  });

  it("une partie finie avant 15 min n'a pas de chiffre à 15 min", () => {
    const short = timeline();
    short.gold = short.gold!.map((s) => s.slice(0, 13));
    const gaps = duelGaps(game(), short, ME_PUUID, "mid");
    expect(row(gaps, "gold").at10).not.toBeNull();
    expect(row(gaps, "gold").at15).toBeNull();
  });

  it("chaque rôle a son duel, toujours vu du côté du joueur", () => {
    const match = game({}, {});
    expect(duelRoles(match, ME_PUUID)).toEqual(["top", "jungle", "mid", "adc", "support"]);
    const top = duelGaps(match, null, ME_PUUID, "top")!;
    expect([top.mine, top.foe]).toEqual([0, 5]);
  });

  it("n'a rien en ARAM ni quand les rôles sont inconnus", () => {
    expect(duelRoles({ ...game(), queueId: 450 }, ME_PUUID)).toEqual([]);
    const blind = game();
    blind.participants = blind.participants.map((p) => ({ ...p, role: null }));
    expect(duelRoles(blind, ME_PUUID)).toEqual([]);
    expect(duelRoles({ ...game(), remake: true }, ME_PUUID)).toEqual([]);
  });
});

describe("la phrase de verdict, d'après l'or", () => {
  it("dit la voie à 15 min puis la suite, sans rien supposer des minutes absentes", () => {
    expect(laneVerdict(900, 2000)).toBe("won");
    expect(laneVerdict(900, -200)).toBe("wonThenBehind");
    expect(laneVerdict(-900, -100)).toBe("lost");
    expect(laneVerdict(-900, 300)).toBe("lostThenAhead");
    expect(laneVerdict(100, 1500)).toBe("evenThenAhead");
    expect(laneVerdict(100, -1500)).toBe("evenThenBehind");
    expect(laneVerdict(100, 200)).toBe("close");
    expect(laneVerdict(null, 1500)).toBe("endAhead");
    expect(laneVerdict(null, -1500)).toBe("endBehind");
    expect(laneVerdict(null, 0)).toBe("close");
  });

  it("la vision n'a qu'un écart de fin", () => {
    const gaps = duelGaps(game({ visionScore: 44 }), timeline(), ME_PUUID, "mid");
    expect(row(gaps, "vision")).toMatchObject({ at10: null, at15: null, end: 14, curve: null });
  });
});

describe("points forts et points faibles de sa partie", () => {
  const champion = sampleAverages({ csPerMin: 7, goldPerMin: 400, damagePerMin: 660, visionPerMin: 1, deaths: 5, durationS: 1800 });

  it("un chiffre ne ressort que s'il dépasse nettement toutes ses références", () => {
    const found = strengths(game({ cs: 270, gold: 12000, damage: 27000, deaths: 9, visionScore: 30 }), ME_PUUID, champion)!;
    expect(found.strong.map((p) => p.id)).toEqual(["damage", "cs"]);
    expect(found.weak.map((p) => p.id)).toEqual(["deaths"]);
    expect(found.strong[1]).toMatchObject({ mine: 9, foe: 200 / 30, average: 7 });
  });

  it("au-dessus du vis-à-vis mais sous la moyenne : ni fort ni faible", () => {
    const found = strengths(game({ damage: 17000 }, { damage: 10000 }), ME_PUUID, champion)!;
    expect(found.strong).toEqual([]);
    expect(found.weak).toEqual([]);
  });

  it("sans moyenne (absente ou échantillon faible), compare au seul vis-à-vis", () => {
    for (const averages of [null, { ...champion, lowData: true }]) {
      const found = strengths(game({ cs: 130 }), ME_PUUID, averages)!;
      expect(found.weak.map((p) => p.id)).toEqual(["cs"]);
      expect(found.weak[0]!.average).toBeNull();
    }
  });

  it("une mort de plus ou de moins ne suffit pas", () => {
    const found = strengths(game({ deaths: 2 }, { deaths: 3 }), ME_PUUID, null)!;
    expect(found.strong).toEqual([]);
  });

  it("ne juge pas une partie de moins de 10 minutes, annulée ou en ARAM", () => {
    expect(strengths({ ...game(), durationS: 500 }, ME_PUUID, champion)).toBeNull();
    expect(strengths({ ...game(), remake: true }, ME_PUUID, champion)).toBeNull();
    expect(strengths({ ...game(), queueId: 450 }, ME_PUUID, champion)).toBeNull();
  });
});
