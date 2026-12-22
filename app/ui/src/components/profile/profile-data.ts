// Ce que le profil calcule sur les parties déjà chargées : aucun appel de plus.
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { hasExtended } from "../match/match-data";
import { scoreOf } from "./score-format";

const played = (matches: readonly MatchSummary[], puuid: string) =>
  matches.flatMap((m) => {
    const p = m.remake || m.durationS <= 0 ? undefined : m.participants.find((x) => x.puuid === puuid);
    return p ? [{ m, p }] : [];
  });

export const PLAYED_WITH_MAX = 5;
/** En dessous, une rencontre relève du hasard. */
const TOGETHER_MIN = 2;

export interface Teammate {
  puuid: string;
  gameName: string;
  tagLine: string;
  games: number;
  wins: number;
}

/** Coéquipiers revus, les plus fréquents d'abord. */
export function playedWith(matches: readonly MatchSummary[], puuid: string): Teammate[] {
  const by = new Map<string, Teammate>();
  for (const { m, p } of played(matches, puuid)) {
    for (const x of m.participants) {
      if (x.puuid === puuid || x.teamId !== p.teamId || !x.gameName || !x.tagLine) continue;
      const t = by.get(x.puuid) ?? { puuid: x.puuid, gameName: x.gameName, tagLine: x.tagLine, games: 0, wins: 0 };
      t.games += 1;
      t.wins += p.win ? 1 : 0;
      by.set(x.puuid, t);
    }
  }
  return [...by.values()]
    .filter((t) => t.games >= TOGETHER_MIN)
    .sort((a, b) => b.games - a.games || b.wins - a.wins)
    .slice(0, PLAYED_WITH_MAX);
}

export type RecordId = "score" | "kills" | "damage" | "csMin" | "vision";
export interface PlayerRecord {
  id: RecordId;
  value: number;
  match: MatchSummary;
}

/** Meilleure partie pour chaque mesure ; une mesure inconnue partout est omise. */
export function records(matches: readonly MatchSummary[], scores: readonly MatchScores[] | undefined, puuid: string): PlayerRecord[] {
  const games = played(matches, puuid);
  const best = (id: RecordId, value: (g: (typeof games)[number]) => number | null): PlayerRecord[] => {
    let top: PlayerRecord | null = null;
    for (const g of games) {
      const v = value(g);
      if (v !== null && v > 0 && (!top || v > top.value)) top = { id, value: v, match: g.m };
    }
    return top ? [top] : [];
  };
  return [
    ...best("score", ({ m }) => scoreOf(scores, m.matchId, puuid)?.points ?? null),
    ...best("kills", ({ p }) => p.kills),
    ...best("damage", ({ p }) => p.damage),
    ...best("csMin", ({ m, p }) => (p.cs * 60) / m.durationS),
    ...best("vision", ({ p }) => (hasExtended(p) ? p.visionScore : null)),
  ];
}

export interface ChampionLine {
  championId: number;
  championName: string;
  games: number;
  wins: number;
  kda: number;
  csMin: number;
  damageMin: number;
  goldMin: number;
  /** Note moyenne /100 ; `null` sans note. */
  score: number | null;
  /** Cinq derniers résultats, le plus récent d'abord. */
  last: boolean[];
}

type Games = ReturnType<typeof played>;

function line(games: Games, scores: readonly MatchScores[] | undefined, puuid: string): ChampionLine {
  const sum = (f: (g: Games[number]) => number) => games.reduce((n, g) => n + f(g), 0);
  const minutes = sum((g) => g.m.durationS) / 60;
  const notes = games.flatMap((g) => scoreOf(scores, g.m.matchId, puuid)?.points ?? []);
  const first = games[0]!.p;
  return {
    championId: first.championId,
    championName: first.championName,
    games: games.length,
    wins: sum((g) => (g.p.win ? 1 : 0)),
    kda: sum((g) => g.p.kills + g.p.assists) / Math.max(1, sum((g) => g.p.deaths)),
    csMin: sum((g) => g.p.cs) / minutes,
    damageMin: sum((g) => g.p.damage) / minutes,
    goldMin: sum((g) => g.p.gold) / minutes,
    score: notes.length > 0 ? notes.reduce((n, v) => n + v, 0) / notes.length : null,
    last: [...games]
      .sort((a, b) => b.m.gameCreation - a.m.gameCreation)
      .slice(0, 5)
      .map((g) => g.p.win),
  };
}

/** Une ligne pour toutes les parties, puis une par champion (les plus joués d'abord). */
export function championTable(matches: readonly MatchSummary[], scores: readonly MatchScores[] | undefined, puuid: string) {
  const games = played(matches, puuid);
  const by = new Map<number, Games>();
  for (const g of games) by.set(g.p.championId, [...(by.get(g.p.championId) ?? []), g]);
  return {
    all: games.length > 0 ? line(games, scores, puuid) : null!,
    rows: [...by.values()]
      .map((list) => line(list, scores, puuid))
      .sort((a, b) => b.games - a.games || b.wins - a.wins || a.championName.localeCompare(b.championName)),
  };
}
