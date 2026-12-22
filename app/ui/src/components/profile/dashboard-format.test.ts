import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleMatch, withScores } from "../../fixtures";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PerformanceAxes } from "../../generated/PerformanceAxes";
import { bestMoments, championResults, recentMatches, roleResults, strongPoint } from "./dashboard-format";

/** Partie n° `n` (0 = la plus récente) où le joueur a les chiffres donnés. */
function match(n: number, me: Partial<MatchParticipant> = {}, over: Partial<MatchSummary> = {}): MatchSummary {
  const m = sampleMatch(0, 1_000_000_000);
  return {
    ...m,
    matchId: `M${n}`,
    gameCreation: 1_000_000_000 - n * 1000,
    remake: false,
    participants: m.participants.map((p) => (p.puuid === ME_PUUID ? { ...p, ...me } : p)),
    ...over,
  };
}

describe("parties retenues", () => {
  it("écarte remakes et parties sans le joueur, de la plus récente à la plus ancienne, dans la fenêtre", () => {
    const ms = [match(2), match(0), match(1, {}, { remake: true }), match(3, {}, { participants: [] })];
    expect(recentMatches(ms, ME_PUUID).map((m) => m.matchId)).toEqual(["M0", "M2"]);
    expect(recentMatches(ms, ME_PUUID, 1).map((m) => m.matchId)).toEqual(["M0"]);
    expect(recentMatches(Array.from({ length: 35 }, (_, i) => match(i)), ME_PUUID)).toHaveLength(30);
  });
});

describe("résultats par rôle", () => {
  it("les cinq rôles dans l'ordre, avec parties, victoires et taux", () => {
    const r = roleResults(
      [match(0, { role: "mid", win: true }), match(1, { role: "mid", win: false }), match(2, { role: "top", win: true }), match(3, { role: null }), match(4, { role: "adc" }, { remake: true })],
      ME_PUUID,
    );
    expect(r).toEqual([
      { role: "top", games: 1, wins: 1, winRate: 1 },
      { role: "jungle", games: 0, wins: 0, winRate: null },
      { role: "mid", games: 2, wins: 1, winRate: 0.5 },
      { role: "adc", games: 0, wins: 0, winRate: null },
      { role: "support", games: 0, wins: 0, winRate: null },
    ]);
  });
});

describe("performance par champion", () => {
  const champ = (championId: number, championName: string, win: boolean, kills = 6, deaths = 2, assists = 4) => ({ championId, championName, win, kills, deaths, assists });

  it("trois premiers puis les suivants, triés par parties, victoires puis nom", () => {
    const r = championResults(
      [
        match(0, champ(103, "Ahri", true)),
        match(1, champ(103, "Ahri", false, 2, 4, 2)),
        match(2, champ(64, "LeeSin", true)),
        match(3, champ(64, "LeeSin", true)),
        match(4, champ(1, "Annie", false)),
        match(5, champ(61, "Orianna", false)),
        match(6, champ(157, "Yasuo", true, 3, 0, 5)),
      ],
      ME_PUUID,
    );
    expect(r.top.map((c) => c.championName)).toEqual(["LeeSin", "Ahri", "Yasuo"]);
    expect(r.rest.map((c) => c.championName)).toEqual(["Annie", "Orianna"]);
    expect(r.top[1]).toEqual({ championId: 103, championName: "Ahri", games: 2, wins: 1, losses: 1, avgKills: 4, avgDeaths: 3, avgAssists: 3, kda: 14 / 6 });
    // Sans mort : le dénominateur vaut 1.
    expect(r.top[2]!.kda).toBe(8);
  });

  it("aucune partie : listes vides", () => {
    expect(championResults([], ME_PUUID)).toEqual({ top: [], rest: [] });
  });
});

describe("meilleurs moments", () => {
  const none = { doubleKills: 0, tripleKills: 0, quadraKills: 0, pentaKills: 0, firstBlood: false };

  it("le plus gros multikill de la partie et le premier sang, datés, du plus récent au plus ancien", () => {
    const r = bestMoments(
      [
        match(2, { ...none, firstBlood: true }),
        // Les compteurs Riot se cumulent : un penta compte aussi un quadra et un triple.
        match(1, { ...none, doubleKills: 1, tripleKills: 1, quadraKills: 1, pentaKills: 1, championId: 103, championName: "Ahri", kills: 18, deaths: 9, assists: 5, win: true }, { queueId: 420 }),
        match(3, { ...none, tripleKills: 2 }),
        match(4, { ...none, quadraKills: 1, tripleKills: 1, firstBlood: true }),
        match(0, { ...none, doubleKills: 3 }),
        match(5, { ...none, pentaKills: 1 }, { remake: true }),
      ],
      ME_PUUID,
    );
    expect(r.map((m) => [m.matchId, m.kind, m.count])).toEqual([
      ["M1", "penta", 1],
      ["M2", "firstBlood", 1],
      ["M3", "triple", 2],
      ["M4", "quadra", 1],
      ["M4", "firstBlood", 1],
    ]);
    expect(r[0]).toEqual({ kind: "penta", count: 1, matchId: "M1", at: 999_999_000, queueId: 420, championId: 103, championName: "Ahri", kills: 18, deaths: 9, assists: 5, win: true });
  });
});

describe("point fort", () => {
  const axes = (over: Partial<PerformanceAxes>): PerformanceAxes => ({ combat: null, survival: null, vision: null, objectives: null, farm: null, ...over });
  const scored = (matches: MatchSummary[], list: PerformanceAxes[]): MatchScores[] =>
    matches.map((m, i) => ({
      matchId: m.matchId,
      players: [{ puuid: ME_PUUID, score: 5, points: 50, rank: 1, axes: list[i]!, bestOfTeam: false, badge: null }],
    }));

  it("l'axe de plus forte moyenne, arrondi sur 100, avec sa courbe de la plus ancienne à la plus récente", () => {
    const ms = [match(0), match(1), match(2)];
    const s = scored(ms, [axes({ combat: 70, vision: 90 }), axes({ combat: 60, vision: 80 }), axes({ combat: 50, vision: 95 })]);
    expect(strongPoint(ms, s, ME_PUUID)).toEqual({ axis: "vision", value: 88, series: [95, 80, 90], games: 3 });
  });

  it("un axe sous 3 valeurs ne compte pas, même s'il est plus haut", () => {
    const ms = [match(0), match(1), match(2)];
    const s = scored(ms, [axes({ farm: 40, objectives: 100 }), axes({ farm: 40, objectives: 100 }), axes({ farm: 40 })]);
    expect(strongPoint(ms, s, ME_PUUID)?.axis).toBe("farm");
  });

  it("sans notes (ancien serveur) ou sous 3 parties : null", () => {
    const ms = [match(0), match(1), match(2)];
    expect(strongPoint(ms, undefined, ME_PUUID)).toBeNull();
    expect(strongPoint(ms, withScores({ puuid: ME_PUUID, start: 0, matches: ms, hasMore: false, scores: [], average: null }).scores, ME_PUUID)).toBeNull();
    expect(strongPoint(ms.slice(0, 2), scored(ms.slice(0, 2), [axes({ farm: 40 }), axes({ farm: 40 })]), ME_PUUID)).toBeNull();
  });
});
