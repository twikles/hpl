import { useEffect, useState } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import { useAction } from "../../ui/action";
import { useUnfriend } from "./useUnfriend";
import type { Friend } from "../../generated/Friend";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { t } from "../../i18n";
import { rankOf, readSnapshot, writeSnapshot } from "../home/friends-data";

interface Props {
  profile: PlayerProfile;
  onNavigate(tab: string): void;
}

/** Sur le profil d'un autre joueur : suivre / ne plus suivre, et « En partie ? ». */
export default function FriendActions({ profile, onNavigate }: Props) {
  const accounts = useAccounts();
  // Comptes pas encore lus, ou illisibles : rien, plutôt que « suivre » sur soi.
  if (accounts && (!accounts.state || accounts.unreadable)) return null;
  const mine = accounts?.state?.accounts.some(
    (a) =>
      a.puuid === profile.puuid ||
      (a.riotId.gameName.toLowerCase() === profile.gameName.toLowerCase() &&
        a.riotId.tagLine.toLowerCase() === profile.tagLine.toLowerCase()),
  );
  if (mine) return null;
  return <Actions key={profile.puuid} profile={profile} onNavigate={onNavigate} />;
}

function Actions({ profile, onNavigate }: Props) {
  const bridge = useBridge();
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [error, setError] = useState("");
  const { puuid, gameName, tagLine } = profile;

  useEffect(() => {
    let alive = true;
    bridge
      .listFriends()
      .then((list) => alive && setFriends(list))
      .catch((err: unknown) => {
        console.error("list_friends", err);
        // Liste illisible : suivre reste possible (l'ancien fichier est gardé à part).
        if (alive) setFriends([]);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const followed = friends?.some((f) => f.puuid === puuid) ?? false;
  const unfriend = useUnfriend(setFriends);
  const toggle = useAction(async () => {
    setError("");
    try {
      if (followed) return await unfriend({ puuid, riotId: { gameName, tagLine }, profileIconId: profile.profileIconId, region: friends?.find((f) => f.puuid === puuid)?.region });
      setFriends(await bridge.addFriend(puuid, { gameName, tagLine }, profile.profileIconId));
      // Le rang est déjà là ; la dernière partie viendra au prochain passage.
      writeSnapshot(puuid, { rank: rankOf(profile), lastGame: readSnapshot(puuid)?.lastGame ?? null, checkedAtMs: 0 });
    } catch (err) {
      console.error("friend", err);
      setError(err === "full" ? t("friends.full") : t("friends.saveFailed"));
    }
  });

  return (
    <div className="friend-actions">
      {friends && (
        // `aria-disabled` plutôt que `disabled` : le bouton garde le clavier pendant l'écriture.
        <button
          type="button"
          className="seg"
          aria-disabled={toggle.busy}
          aria-busy={toggle.busy || undefined}
          aria-label={t(followed ? "friends.unfollowFor" : "friends.followFor", { name: `${gameName}#${tagLine}` })}
          onClick={() => toggle.run()}
        >
          {t(followed ? "friends.unfollow" : "friends.follow")}
        </button>
      )}
      <button type="button" className="seg" onClick={() => onNavigate("live")}>
        {t("friends.isPlaying")}
      </button>
      {error && (
        <p role="alert" className="note-error">
          {error}
        </p>
      )}
    </div>
  );
}
