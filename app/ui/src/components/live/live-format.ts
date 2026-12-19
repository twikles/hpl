import type { LiveBan } from "../../generated/LiveBan";
import type { LiveParticipant } from "../../generated/LiveParticipant";
import type { RankedEntry } from "../../generated/RankedEntry";
import { rankLabel } from "../../profile-format";

export const BLUE = 100;
export const RED = 200;

export const team = (ps: readonly LiveParticipant[], id: number): LiveParticipant[] => ps.filter((p) => p.teamId === id);
export const bansOf = (bans: readonly LiveBan[], id: number): LiveBan[] =>
  bans.filter((b) => b.teamId === id && b.championId > 0).sort((a, b) => a.pickTurn - b.pickTurn);

/** `Émeraude II · 45 LP`. */
export const rankText = (e: RankedEntry): string => `${rankLabel(e.tier, e.division)} \u00b7 ${e.lp} LP`;

/** Durée écoulée : `12:05`. */
export function clock(lengthS: number): string {
  const s = Math.max(0, Math.floor(lengthS));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
