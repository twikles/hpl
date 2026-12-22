// Qui montrer dans la carte « à la une » : trois joueurs en grand, les sept autres en petit.
import type { LiveGame } from "../../../generated/LiveGame";
import type { MatchSummary } from "../../../generated/MatchSummary";
import type { RiotId } from "../../../generated/RiotId";
import type { Role } from "../../../generated/Role";

export interface Seat {
  puuid: string;
  championId: number;
  championName: string;
  /** Vide quand Riot ne donne pas le nom. */
  name: string;
  role: Role | null;
  teamId: number;
}

export interface Slide {
  key: string;
  kind: "live" | "last";
  lead: Seat;
  ally: Seat | undefined;
  foe: Seat | undefined;
  allies: Seat[];
  foes: Seat[];
  /** Début (en direct) ou fin (partie jouée), en ms ; 0 : pas encore commencée. */
  at: number;
  win?: boolean;
  /** Ami dont on regarde la partie. */
  friend?: RiotId;
}

/** Coéquipier mis en avant, par préférence de poste (jamais le mien). */
const PARTNERS: readonly Role[] = ["jungle", "mid", "adc", "support", "top"];

function seats(all: Seat[], lead: Seat) {
  const mates = all.filter((s) => s !== lead && s.teamId === lead.teamId);
  const others = all.filter((s) => s.teamId !== lead.teamId);
  const ally = (lead.role && PARTNERS.filter((r) => r !== lead.role).map((r) => mates.find((s) => s.role === r)).find(Boolean)) || mates[0];
  const foe = (lead.role && others.find((s) => s.role === lead.role)) || others[0];
  return { lead, ally, foe, allies: mates.filter((s) => s !== ally), foes: others.filter((s) => s !== foe) };
}

export function lastSlide(match: MatchSummary, puuid: string): Slide | null {
  const all: Seat[] = match.participants.map((p) => ({
    puuid: p.puuid,
    championId: p.championId,
    championName: p.championName,
    name: p.gameName,
    role: p.role,
    teamId: p.teamId,
  }));
  const at = all.findIndex((s) => s.puuid === puuid);
  if (at < 0) return null;
  const win = match.participants[at]!.win;
  return { key: match.matchId, kind: "last", ...seats(all, all[at]!), at: match.gameCreation + match.durationS * 1000, win };
}

export function liveSlide(game: LiveGame, puuid: string, friend: RiotId): Slide | null {
  const all: Seat[] = game.participants.map((p) => ({
    puuid: p.puuid,
    championId: p.championId,
    championName: "",
    name: p.puuid === puuid ? friend.gameName : (p.riotId?.gameName ?? ""),
    role: null,
    teamId: p.teamId,
  }));
  const lead = all.find((s) => s.puuid === puuid);
  return lead ? { key: `${game.gameId}-${puuid}`, kind: "live", ...seats(all, lead), at: game.startedAtMs, friend } : null;
}
