import { useBridge } from "../../bridge";
import type { Friend } from "../../generated/Friend";
import { t } from "../../i18n";
import { rankLabel } from "../../profile-format";
import { readSnapshot } from "./friends-data";
import { rankFriends } from "./ranking";

/** Classement des amis suivis, d'après ce qui est déjà en cache : aucun appel. */
export default function FriendRanking({ friends }: { friends: readonly Friend[] }) {
  const bridge = useBridge();
  const rows = rankFriends(friends, (f) => {
    const snap = readSnapshot(f.puuid);
    // L'instantané ne garde que le solo/duo, sinon le flex, sinon rien.
    if (snap) return snap.rank;
    const profile = bridge.peek?.("getProfile", f.riotId.gameName, f.riotId.tagLine);
    return profile?.puuid === f.puuid ? profile.solo : undefined;
  });
  // Aucun rang lu : un classement vide n'apprend rien.
  if (rows.every((r) => !r.entry)) return null;
  return (
    <section className="card">
      <h2 className="label">{t("friends.ranking.title")}</h2>
      <ol className="friend-ranking" aria-label={t("friends.ranking.aria")}>
        {rows.map((r) => (
          <li key={r.friend.puuid}>
            <span className="mono">{r.position ?? "—"}</span>
            <span>
              {r.friend.riotId.gameName}
              <span className="muted">#{r.friend.riotId.tagLine}</span>
            </span>
            <span className={r.entry ? "mono" : "muted"}>
              {r.entry
                ? `${rankLabel(r.entry.tier, r.entry.division)} · ${r.entry.lp} LP`
                : t(r.entry === null ? "account.unranked" : "friends.ranking.unread")}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
