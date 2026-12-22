import Icon from "../Icon";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import { splashUrl } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Friend } from "../../generated/Friend";
import type { LiveGame } from "../../generated/LiveGame";
import { t } from "../../i18n";
import { championImage, championName, duration, profileIconUrl, rankLabel, since } from "../../profile-format";
import type { TabProps } from "../../tabs";
import GameIcon from "../GameIcon";
import Art from "./dash/Art";
import { splashOf } from "./dash/dash-data";
import { forgetSnapshot, friendsMemory, readSnapshot, refreshFriends, shownPresence } from "./friends-data";

/** Rythme auquel on regarde s'il y a quelque chose à faire ; les budgets sont dans `friends-data`. */
const TICK_MS = 15_000;
/** Panneaux côte à côte sur le tableau de bord ; les autres sont dans la liste. */
const PANELS = 3;

/**
 * Props : le catalogue (images, noms) et les deux actions de `TabProps` pour
 * ouvrir le profil (`onSearch` + « profile ») ou la partie (« live ») d'un ami.
 */
export type FriendsProps = Pick<TabProps, "catalog" | "onSearch" | "onNavigate"> & {
  /** Tableau de bord : panneaux biseautés des amis en partie, sinon la liste compacte. */
  variant?: "dash";
};

const idText = (f: Friend) => `${f.riotId.gameName}#${f.riotId.tagLine}`;

function Tile({ friend, game, catalog, onWatch }: { friend: Friend; game: LiveGame; catalog: Catalog | null; onWatch(): void }) {
  const championId = game.participants.find((p) => p.puuid === friend.puuid)?.championId ?? 0;
  const portrait = championImage(catalog, championId, "");
  const splash = portrait ? splashUrl({ championImage: portrait, championSplash: "" }) : null;
  const elapsed = game.startedAtMs > 0 ? Math.max(0, Math.floor((Date.now() - game.startedAtMs) / 1000)) : 0;
  return (
    <li className="friend-tile">
      {splash && <img src={splash} alt="" loading="lazy" />}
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

/** Amis suivis : qui joue en ce moment, rang et dernière partie. */
export default function Friends({ catalog, onSearch, onNavigate, variant }: FriendsProps) {
  const bridge = useBridge();
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [removeFailed, setRemoveFailed] = useState(false);
  // Tableau de bord : la liste reste affichée quand on l'a demandée ou qu'on s'y trouve.
  const [showList, setShowList] = useState(false);
  const listCard = useRef<HTMLElement>(null);
  const lastFocused = useRef<Element | null>(null);

  useEffect(() => {
    let alive = true;
    bridge
      .listFriends()
      .then((list) => alive && setFriends(list))
      .catch((err: unknown) => {
        console.error("list_friends", err);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (!friends?.length) return;
    let alive = true;
    // La coque cache la fenêtre sans que `visibilityState` change : on le lui demande.
    let windowShown = false;
    let heard = false;
    const stop = () => !alive || !windowShown || document.visibilityState !== "visible";
    const run = () => {
      redraw();
      void refreshFriends(bridge, friends, stop, () => alive && redraw());
    };
    run();
    const timer = setInterval(run, TICK_MS);
    document.addEventListener("visibilitychange", run);
    const unlisten = bridge.onWindowVisible((v) => {
      heard = true;
      windowShown = v;
      run();
    });
    bridge
      .isWindowVisible()
      .then((v) => {
        if (!alive || heard) return;
        windowShown = v;
        run();
      })
      .catch((err: unknown) => console.error("is_window_visible", err));
    return () => {
      alive = false;
      unlisten();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [bridge, friends]);

  const open = (f: Friend, screen: "profile" | "live") => {
    onSearch(f.riotId);
    onNavigate(screen);
  };
  const remove = (f: Friend) => {
    setRemoveFailed(false);
    bridge
      .removeFriend(f.puuid)
      .then((list) => {
        forgetSnapshot(f.puuid);
        setFriends(list);
        // Le bouton « Retirer » disparaît : le clavier reste sur la carte.
        listCard.current?.focus();
      })
      .catch((err: unknown) => {
        console.error("remove_friend", err);
        setRemoveFailed(true);
      });
  };

  const memory = friendsMemory(bridge);
  const now = Date.now();
  const playing = (friends ?? []).flatMap((friend) => {
    const game = shownPresence(memory, friend.puuid, now)?.game;
    return game ? [{ friend, game }] : [];
  });

  // Plus personne en partie : la prochaine fois, les panneaux reviennent.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (wasPlaying.current && playing.length === 0) setShowList(false);
    wasPlaying.current = playing.length > 0;
  }, [playing.length]);
  // Un élément qui disparaît avec le focus le laisse sur la carte.
  useLayoutEffect(() => {
    const was = lastFocused.current;
    if (!was || was.isConnected || document.activeElement !== document.body) return;
    lastFocused.current = null;
    listCard.current?.focus();
  });

  const announce = (
    // Annonce vocale quand quelqu'un se met à jouer, sans relire les tuiles. La zone reste en place.
    <p className="sr-only" aria-live="polite">
      {playing.length > 0 ? t("friends.playingNames", { names: playing.map((p) => p.friend.riotId.gameName).join(", ") }) : ""}
    </p>
  );
  const alert = removeFailed && <p role="alert">{t("friends.saveFailed")}</p>;
  const live = variant === "dash" && playing.length > 0 && !showList;
  const first = playing[0]?.game;
  const elapsed = first && first.startedAtMs > 0 ? Math.max(0, Math.floor((now - first.startedAtMs) / 1000)) : 0;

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
    body = (
      <>
        <p className="muted">{t("friends.empty")}</p>
        {variant === "dash" && (
          <button type="button" className="seg" onClick={() => onNavigate("profile")}>
            {t("dash.friends.search")}
          </button>
        )}
      </>
    );
  } else {
    body = (
      <ul className="friend-list" aria-label={t("friends.listAria")} onFocus={() => setShowList(true)}>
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
                {variant === "dash" && presence?.game && (
                  <button type="button" className="tl-sort" aria-label={t("friends.watchFor", { name: idText(f) })} onClick={() => open(f, "live")}>
                    {t("friends.watch")}
                  </button>
                )}
                {missing && (
                  <span className="muted">
                    {t("friends.missing")}{" "}
                    <button type="button" className="tl-sort" aria-label={t("friends.removeFor", { name: idText(f) })} onClick={() => remove(f)}>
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

  if (variant === "dash") {
    return (
      <div className="dfriends-slot">
        {announce}
        <section
          ref={listCard}
          tabIndex={-1}
          className={`dbox ${live ? "dlive" : "dfriends"}`}
          aria-label={t(live ? "friends.playing" : "friends.title")}
          onFocus={(e) => (lastFocused.current = e.target)}
        >
          <div className="dfriends-head">
            {live ? (
              <h2 className="dlive-badge">
                <Icon name="live" size={11} /> {elapsed > 0 ? duration(elapsed) : t("friends.starting")} · {t("friends.playing")}
              </h2>
            ) : (
              <h2>{t("friends.title")}</h2>
            )}
            {playing.length > 0 && (
              <button type="button" className="dfriends-switch" onClick={() => setShowList(live)}>
                {!live
                  ? t("friends.playingCount", { n: playing.length })
                  : playing.length > PANELS
                    ? t("friends.more", { n: playing.length - PANELS })
                    : t("friends.all")}
              </button>
            )}
          </div>
          {live ? (
            <ul>
              {playing.slice(0, PANELS).map(({ friend, game }) => {
                const championId = game.participants.find((p) => p.puuid === friend.puuid)?.championId ?? 0;
                return (
                  <li key={friend.puuid}>
                    <button type="button" aria-label={t("friends.watchFor", { name: idText(friend) })} onClick={() => open(friend, "live")}>
                      <Art className="dbox-art" src={splashOf(catalog, championId, "")} />
                      <span className="dlive-name">
                        <strong>{friend.riotId.gameName}</strong>
                        <small>{championName(catalog, championId, "")}</small>
                      </span>
                      <span className="dlive-watch">{t("friends.watch")}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            body
          )}
          {alert}
        </section>
      </div>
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
    </div>
  );
}
