// Classement des amis suivis par leur rang officiel en solo/duo. Aucune note
// ni rang déduit ; à égalité, même place.
import type { Friend } from "../../generated/Friend";
import type { RankedEntry } from "../../generated/RankedEntry";
import { LANG } from "../../i18n";

const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISIONS = ["IV", "III", "II", "I"];
/** Maître et au-delà n'ont pas de division : seuls le palier et les LP comptent. */
const APEX = TIERS.indexOf("MASTER");

export interface RankRow {
  friend: Friend;
  /** `null` : non classé ou rang pas encore lu. */
  position: number | null;
  /** `null` : non classé en solo/duo ; `undefined` : pas encore lu. */
  entry: RankedEntry | null | undefined;
}

const value = (e: RankedEntry): number[] => {
  const tier = TIERS.indexOf(e.tier.toUpperCase());
  return [tier, tier >= APEX ? 0 : DIVISIONS.indexOf(e.division), e.lp];
};
const compare = (a: RankedEntry, b: RankedEntry) => {
  const [x, y] = [value(a), value(b)];
  return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!;
};
const byName = (a: RankRow, b: RankRow) => a.friend.riotId.gameName.localeCompare(b.friend.riotId.gameName, LANG);

export function rankFriends(friends: readonly Friend[], rankOf: (f: Friend) => RankedEntry | null | undefined): RankRow[] {
  const rows: RankRow[] = friends.map((friend) => {
    const read = rankOf(friend);
    // Un rang flex ne se compare pas à un rang solo/duo.
    return { friend, position: null, entry: read && read.queue !== "solo" ? null : read };
  });
  const ranked = rows.filter((r) => r.entry).sort((a, b) => compare(a.entry!, b.entry!) || byName(a, b));
  ranked.forEach((r, i) => {
    const above = ranked[i - 1];
    r.position = above && compare(above.entry!, r.entry!) === 0 ? above.position : i + 1;
  });
  return [...ranked, ...rows.filter((r) => r.entry === null).sort(byName), ...rows.filter((r) => r.entry === undefined).sort(byName)];
}
