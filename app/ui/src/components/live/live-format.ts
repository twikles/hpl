import { count } from "../../format";
import type { LiveBan } from "../../generated/LiveBan";
import type { LiveParticipant } from "../../generated/LiveParticipant";

export const BLUE = 100;
export const RED = 200;

export const team = (ps: readonly LiveParticipant[], id: number): LiveParticipant[] => ps.filter((p) => p.teamId === id);
export const bansOf = (bans: readonly LiveBan[], id: number): LiveBan[] =>
  bans.filter((b) => b.teamId === id && b.championId > 0).sort((a, b) => a.pickTurn - b.pickTurn);

/** Durée écoulée : `12:05`. */
export function clock(lengthS: number): string {
  const s = Math.max(0, Math.floor(lengthS));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Points de maîtrise en court : `412 k`, `850`. */
export const points = (n: number): string => (n < 1000 ? count(n) : `${count(Math.round(n / 1000))} k`);
