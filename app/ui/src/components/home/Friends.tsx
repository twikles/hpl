import { useRef, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { Friend } from "../../generated/Friend";
import type { LiveGame } from "../../generated/LiveGame";
import { t } from "../../i18n";
import { useKeyedAction } from "../../ui/action";
import { useUnfriend } from "../profile/useUnfriend";
import { championName, duration, profileIconUrl, rankLabel, since } from "../../profile-format";
import type { TabProps } from "../../tabs";
import GameIcon from "../GameIcon";
import { centeredOf } from "./dash/dash-data";
import FriendRanking from "./FriendRanking";
import { readSnapshot, shownPresence } from "./friends-data";
import { useFriendsWatch } from "./useFriendsWatch";
import Pic from "../Pic";

/**
 * Props : le catalogue (images, noms) et les deux actions de `TabProps` pour
 * ouvrir le profil (`onSearch` + « profile ») ou la partie (« live ») d'un ami.
 */
export type FriendsProps = Pick<TabProps, "catalog" | "onSearch" | "onNavigate">;

const idText = (f: Friend) => `${f.riotId.gameName}#${f.riotId.tagLine}`;

function Tile({ friend, game, catalog, onWatch }: { friend: Friend; game: LiveGame; catalog: Catalog | null; onWatch(): void }) {
  const championId = game.participants.find((p) => p.puuid === friend.puuid)?.championId ?? 0;
  const splash = centeredOf(catalog, championId, "");
  const elapsed = game.startedAtMs > 0 ? Math.max(0, Math.floor((Date.now() - game.startedAtMs) / 1000)) : 0;
  return (
    <li className="friend-tile">
      <Pic src={splash ?? undefined} loading="lazy" />
      <span className="friend-clock mono">{elapsed > 0 ? duration(elapsed) : t("friends.starting")}</span>
      <div className="friend-tile-text">
        <strong>{friend.riotId.gameName}</strong>
        <span>{championName(catalog, championId, "")}</span>
        <button type="button" className="seg friend-watch" aria-label={t("friends.watchFor", { name: idText(friend) })} onClick={onWatch}>
          {t("friends.watch")}
        </button>
      </div>
    </li>
  );
}

/** Amis suivis : qui joue en ce moment, rang et dernière partie (écran Joueur). */
export default function Friends({ catalog, onSearch, onNavigate }: FriendsProps) {
  const { friends, setFriends, failed, memory, now, playing } = useFriendsWatch();
  const [removeFailed, setRemoveFailed] = useState(false);
  const listCard = useRef<HTMLElement>(null);

  const open = (f: Friend, screen: "profile" | "live") => {
    onSearch(f.riotId);
    onNavigate(screen);
  };
  const unfriend = useUnfriend(setFriends);
  // Verrou par ami : en retirer un second pendant l'écriture du premier n'est pas un double clic.
  const removing = useKeyedAction();
  const remove = (f: Friend) => removing.run(f.puuid, async () => {
    setRemoveFailed(false);
    try {
      await unfriend(f);
      // Le bouton « Retirer » disparaît : le clavier reste sur la carte.
      listCard.current?.focus();
    } catch (err) {
      console.error("remove_friend", err);
      setRemoveFailed(true);
    }
  });

  const announce = (
    // Annonce vocale quand quelqu'un se met à jouer, sans relire les tuiles. La zone reste en place.
    <p className="sr-only" aria-live="polite">
      {playing.length > 0 ? t("friends.playingNames", { names: playing.map((p) => p.friend.riotId.gameName).join(", ") }) : ""}
    </p>
  );
  const alert = removeFailed && <p role="alert">{t("friends.saveFailed")}</p>;

  let body;
  if (failed) {
    body = <p role="alert">{t("friends.unreadable")}</p>;
  } else if (!friends) {
    body = (
      <p role="status" className="muted">
        {t("friends.loading")}
      </p>
    );
  } else if (friends.length === 0) {
    body = <p className="muted">{t("friends.empty")}</p>;
  } else {
    body = (
      <ul className="friend-list" aria-label={t("friends.listAria")}>
        {friends.map((f) => {
          const snap = readSnapshot(f.puuid);
          const presence = shownPresence(memory, f.puuid, now);
          const last = snap?.lastGame;
          const missing = memory.missing.has(f.puuid);
          return (
            <li key={f.puuid} className="friend-row">
              <GameIcon src={profileIconUrl(catalog, f.profileIconId)} fallback={f.riotId.gameName.slice(0, 1)} />
              <span className="friend-id">
                <button type="button" className="tl-sort" aria-label={t("friends.profileFor", { name: idText(f) })} onClick={() => open(f, "profile")}>
                  {f.riotId.gameName}
                  <span className="muted">#{f.riotId.tagLine}</span>
                </button>
                <span className="muted">
                  {!snap ? t("friends.pending") : snap.rank ? `${rankLabel(snap.rank.tier, snap.rank.division)} · ${snap.rank.lp} LP` : t("account.unranked")}
                </span>
              </span>
              <span className="friend-last">
                {last && (
                  <>
                    <span>
                      {last.remake ? t("friends.remake") : last.win ? t("friends.win") : t("friends.loss")}
                      {" · "}
                      {championName(catalog, last.championId, last.championName)}
                      {" · "}
                      <span className="mono">
                        {last.kills}/{last.deaths}/{last.assists}
                      </span>
                    </span>
                    <span className="muted">{since(last.endedAtMs, now)}</span>
                  </>
                )}
                {presence && (
                  <span className={presence.game ? "friend-on" : "muted"}>
                    {presence.game ? t("friends.inGame") : presence.game === null ? t("friends.notInGame") : t("friends.unknown")}
                  </span>
                )}
                {missing && (
                  <span className="muted">
                    {t("friends.missing")}{" "}
                    <button type="button" className="seg" aria-label={t("friends.removeFor", { name: idText(f) })} aria-busy={removing.busy(f.puuid) || undefined} onClick={() => remove(f)}>
                      {t("friends.remove")}
                    </button>
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="friends">
      {playing.length > 0 && (
        <section className="card" aria-label={t("friends.playing")}>
          <h2 className="label">{t("friends.playing")}</h2>
          <ul className="friend-tiles">
            {playing.map(({ friend, game }) => (
              <Tile key={friend.puuid} friend={friend} game={game} catalog={catalog} onWatch={() => open(friend, "live")} />
            ))}
          </ul>
        </section>
      )}
      {announce}
      <section ref={listCard} tabIndex={-1} className="card" aria-label={t("friends.title")}>
        <h2 className="label">{t("friends.title")}</h2>
        {body}
        {alert}
      </section>
      {friends && friends.length > 1 && <FriendRanking friends={friends} />}
    </div>
  );
}
