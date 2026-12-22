import { useEffect, useState } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { Friend } from "../../generated/Friend";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { t } from "../../i18n";
import { forgetSnapshot, rankOf, readSnapshot, writeSnapshot } from "../home/friends-data";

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
  const [busy, setBusy] = useState(false);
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
  const toggle = () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const action = followed ? bridge.removeFriend(puuid) : bridge.addFriend(puuid, { gameName, tagLine }, profile.profileIconId);
    action
      .then((list) => {
        setFriends(list);
        if (followed) forgetSnapshot(puuid);
        // Le rang est déjà là ; la dernière partie viendra au prochain passage.
        else writeSnapshot(puuid, { rank: rankOf(profile), lastGame: readSnapshot(puuid)?.lastGame ?? null, checkedAtMs: 0 });
      })
      .catch((err: unknown) => {
        console.error("friend", err);
        setError(err === "full" ? t("friends.full") : t("friends.saveFailed"));
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="friend-actions">
      {friends && (
        // `aria-disabled` plutôt que `disabled` : le bouton garde le clavier pendant l'écriture.
        <button
          type="button"
          className="seg"
          aria-disabled={busy}
          aria-label={t(followed ? "friends.unfollowFor" : "friends.followFor", { name: `${gameName}#${tagLine}` })}
          onClick={toggle}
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
