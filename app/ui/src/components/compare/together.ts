// Parties où deux joueurs cherchés apparaissent, d'après les historiques déjà chargés.
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";

export interface SharedMatch {
  match: MatchSummary;
  a: MatchParticipant;
  b: MatchParticipant;
  ally: boolean;
}

export interface Together {
  /** Les plus récentes d'abord. */
  matches: SharedMatch[];
  ally: { games: number; wins: number };
  versus: { games: number; aWins: number; bWins: number };
}

/** Un joueur sans Riot ID dans la partie est masqué : il n'y est pas reconnu. */
const shown = (m: MatchSummary, puuid: string) => m.participants.find((p) => p.puuid === puuid && p.gameName && p.tagLine);

export function together(listA: readonly MatchSummary[], listB: readonly MatchSummary[], puuidA: string, puuidB: string): Together {
  const found = new Map<string, SharedMatch>();
  if (puuidA !== puuidB) {
    for (const match of [...listA, ...listB]) {
      if (match.remake || match.durationS <= 0 || found.has(match.matchId)) continue;
      const a = shown(match, puuidA);
      const b = shown(match, puuidB);
      if (a && b) found.set(match.matchId, { match, a, b, ally: a.teamId === b.teamId });
    }
  }
  const matches = [...found.values()].sort((x, y) => y.match.gameCreation - x.match.gameCreation);
  const allies = matches.filter((m) => m.ally);
  const rivals = matches.filter((m) => !m.ally);
  return {
    matches,
    ally: { games: allies.length, wins: allies.filter((m) => m.a.win).length },
    versus: { games: rivals.length, aWins: rivals.filter((m) => m.a.win).length, bWins: rivals.filter((m) => m.b.win).length },
  };
}
