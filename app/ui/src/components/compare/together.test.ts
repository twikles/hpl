import { describe, expect, it } from "vitest";
import { sampleHistory } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import { together } from "./together";

/** Partie où les deux joueurs cherchés occupent les places `ia` et `ib` (0-4 bleu, 5-9 rouge). */
const game = (n: number, ia: number | null, ib: number | null, over: Partial<MatchSummary> = {}): MatchSummary => {
  const base = sampleHistory(0, "x").matches[0]!;
  const participants = base.participants.map((p, i) => ({
    ...p,
    puuid: i === ia ? "A" : i === ib ? "B" : `other-${i}`,
    gameName: `J${i}`,
    tagLine: "EUW",
    teamId: i < 5 ? 100 : 200,
    win: i < 5,
  }));
  return { ...base, matchId: `EUW1_${n}`, gameCreation: n, remake: false, durationS: 1800, participants, ...over };
};

describe("together", () => {
  it("sépare les parties alliées des parties face à face, sans compter deux fois", () => {
    const ally = game(3, 0, 1);
    const allyLoss = game(2, 5, 6);
    const versus = game(1, 0, 5);
    const r = together([ally, allyLoss, versus], [ally, game(9, null, 0)], "A", "B");
    expect(r.ally).toEqual({ games: 2, wins: 1 });
    expect(r.versus).toEqual({ games: 1, aWins: 1, bWins: 0 });
    expect(r.matches.map((m) => m.match.matchId)).toEqual(["EUW1_3", "EUW1_2", "EUW1_1"]);
  });

  it("prend les parties vues d'un seul des deux historiques", () => {
    expect(together([], [game(4, 0, 1)], "A", "B").ally.games).toBe(1);
  });

  it("ignore les parties annulées", () => {
    expect(together([game(1, 0, 1, { remake: true })], [], "A", "B").matches).toEqual([]);
  });

  it("n'identifie jamais un joueur masqué dans la partie", () => {
    const hidden = game(1, 0, 1);
    hidden.participants[1] = { ...hidden.participants[1]!, gameName: "", tagLine: "" };
    expect(together([hidden], [], "A", "B").matches).toEqual([]);
  });

  it("ne rapproche pas un joueur de lui-même", () => {
    expect(together([game(1, 0, 1)], [], "A", "A").matches).toEqual([]);
  });
});
