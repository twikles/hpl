import type { LiveDetails } from "../../generated/LiveDetails";
import type { LiveParticipant } from "../../generated/LiveParticipant";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchScores } from "../../generated/MatchScores";
import type { PlayerScore } from "../../generated/PlayerScore";
import type { LivePlayerDetail } from "../../generated/LivePlayerDetail";
import type { MatchSummary } from "../../generated/MatchSummary";
import { ladder, winRate } from "../../profile-format";

/** Parties montrées quand on ouvre un joueur. */
export const RECENT = 10;

export type Tag = { key: "first" | "main" | "strong" | "weak" | "winStreak" | "lossStreak" | "offRole"; good: boolean; n?: number };

/** Ce que disent le rang et la maîtrise, sans rien charger de plus. */
export function rankTags(d: LivePlayerDetail | undefined): Tag[] {
  const tags: Tag[] = [];
  if (d?.mastery) {
    if (d.mastery.points === 0) tags.push({ key: "first", good: false });
    else if (d.mastery.points >= 200_000) tags.push({ key: "main", good: true });
  }
  const ranked = d?.solo ?? d?.flex;
  const games = ranked ? ranked.wins + ranked.losses : 0;
  if (ranked && games >= 30) {
    const rate = winRate(ranked.wins, games);
    if (rate >= 0.6) tags.push({ key: "strong", good: true });
    else if (rate <= 0.45) tags.push({ key: "weak", good: false });
  }
  return tags;
}

/** Une partie passée d'un joueur : sa ligne du tableau, et la note si le serveur la donne. */
export interface Game {
  id: string;
  me: MatchParticipant;
  queueId: number;
  durationS: number;
  score: PlayerScore | undefined;
}

export interface Recent {
  games: Game[];
  wins: number;
  champion: { wins: number; losses: number };
  tags: Tag[];
}

/** Les dernières parties d'un joueur (de la plus récente à la plus ancienne), sans les annulées. */
export function recentOf(matches: readonly MatchSummary[], p: LiveParticipant, scores: readonly MatchScores[] = []): Recent {
  const mine = matches.flatMap((m) => {
    const me = m.remake ? undefined : m.participants.find((x) => x.puuid === p.puuid);
    const score = scores.find((x) => x.matchId === m.matchId)?.players.find((x) => x.puuid === p.puuid);
    return me ? [{ id: m.matchId, me, queueId: m.queueId, durationS: m.durationS, score }] : [];
  });
  const games = mine.slice(0, RECENT);
  const on = games.filter((g) => g.me.championId === p.championId);
  const tags: Tag[] = [];
  const other = games.findIndex((g) => g.me.win !== games[0]?.me.win);
  const streak = other < 0 ? games.length : other;
  if (streak >= 3) tags.push(games[0]!.me.win ? { key: "winStreak", good: true, n: streak } : { key: "lossStreak", good: false, n: streak });
  const roled = mine.filter((g) => g.me.role);
  if (p.role && roled.length >= 8 && roled.filter((g) => g.me.role === p.role).length / roled.length < 0.2) tags.push({ key: "offRole", good: false });
  return {
    games,
    wins: games.filter((g) => g.me.win).length,
    champion: { wins: on.filter((g) => g.me.win).length, losses: on.filter((g) => !g.me.win).length },
    tags,
  };
}

/** Moyennes d'une équipe sur ses joueurs classés ; `null` sans aucun. */
export function teamAverage(players: readonly LiveParticipant[], details: LiveDetails | null): { ladder: number; winRate: number } | null {
  const ranked = players.flatMap((p) => {
    const d = details?.players.find((x) => x.puuid === p.puuid);
    const entry = !p.bot && p.riotId ? (d?.solo ?? d?.flex) : null;
    return entry ? [entry] : [];
  });
  if (!ranked.length) return null;
  const mean = (of: (e: (typeof ranked)[number]) => number) => ranked.reduce((sum, e) => sum + of(e), 0) / ranked.length;
  return { ladder: Math.round(mean((e) => ladder(e))), winRate: mean((e) => winRate(e.wins, e.wins + e.losses)) };
}
