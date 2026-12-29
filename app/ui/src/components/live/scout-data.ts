import type { LiveDetails } from "../../generated/LiveDetails";
import type { LiveParticipant } from "../../generated/LiveParticipant";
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

export interface Recent {
  games: { id: string; championId: number; championName: string; win: boolean; kills: number; deaths: number; assists: number }[];
  wins: number;
  champion: { wins: number; losses: number };
  tags: Tag[];
}

/** Les dernières parties d'un joueur (de la plus récente à la plus ancienne), sans les annulées. */
export function recentOf(matches: readonly MatchSummary[], p: LiveParticipant): Recent {
  const mine = matches.flatMap((m) => {
    const me = m.remake ? undefined : m.participants.find((x) => x.puuid === p.puuid);
    return me ? [{ ...me, id: m.matchId }] : [];
  });
  const games = mine.slice(0, RECENT);
  const on = games.filter((g) => g.championId === p.championId);
  const tags: Tag[] = [];
  const other = games.findIndex((g) => g.win !== games[0]?.win);
  const streak = other < 0 ? games.length : other;
  if (streak >= 3) tags.push(games[0]!.win ? { key: "winStreak", good: true, n: streak } : { key: "lossStreak", good: false, n: streak });
  const roled = mine.filter((g) => g.role);
  if (p.role && roled.length >= 8 && roled.filter((g) => g.role === p.role).length / roled.length < 0.2) tags.push({ key: "offRole", good: false });
  return {
    games,
    wins: games.filter((g) => g.win).length,
    champion: { wins: on.filter((g) => g.win).length, losses: on.filter((g) => !g.win).length },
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
