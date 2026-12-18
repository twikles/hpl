import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import MatchRow from "../components/profile/MatchRow";
import PlayerSearch from "../components/profile/PlayerSearch";
import Skel from "../components/Skeleton";
import { t } from "../i18n";
import type { Catalog } from "../generated/Catalog";
import type { MatchSummary } from "../generated/MatchSummary";
import type { RiotId } from "../generated/RiotId";
import type { PlayerView } from "../player";
import { profileErrorText } from "../profile-format";

interface Props {
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(): void;
}

interface Pages {
  puuid: string;
  matches: MatchSummary[];
  hasMore: boolean;
  loading: boolean;
  error: string;
}

function RowsSkeleton({ n }: { n: number }) {
  return (
    <ul className="matches" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <li className="match skel-row" key={i}>
          <Skel w={90} h={34} />
          <Skel w={48} h={48} r={10} />
          <Skel w={90} h={30} />
          <Skel w={70} h={30} />
          <Skel w={230} h={28} r={6} />
        </li>
      ))}
    </ul>
  );
}

export default function History({ player, catalog, onSearch, onBack, onSettings }: Props) {
  const bridge = useBridge();
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
  const [pages, setPages] = useState<Pages | null>(null);

  const load = (who: string, start: number) => {
    setPages((p) =>
      p && p.puuid === who
        ? { ...p, loading: true, error: "" }
        : { puuid: who, matches: [], hasMore: false, loading: true, error: "" },
    );
    bridge
      .getHistory(who, start)
      .then((page) =>
        setPages((p) => {
          if (!p || p.puuid !== who) return p;
          const seen = new Set(p.matches.map((m) => m.matchId));
          const fresh = page.matches.filter((m) => !seen.has(m.matchId));
          // Newest first, whatever the page: a game played since the last load
          // (page 0 fetched again) goes on top, not at the bottom.
          const matches = [...p.matches, ...fresh].sort((a, b) => b.gameCreation - a.gameCreation);
          return {
            ...p,
            matches,
            hasMore: page.hasMore,
            loading: false,
          };
        }),
      )
      .catch((err: unknown) => {
        console.error("get_history", err);
        setPages((p) => (p && p.puuid === who ? { ...p, loading: false, error: profileErrorText(err) } : p));
      });
  };

  useEffect(() => {
    if (puuid) load(puuid, 0);
    // `load` ne dépend que du bridge.
  }, [bridge, puuid]);

  const search = (
    <PlayerSearch friend={player.friend} onSearch={onSearch} onBack={onBack} canGoBack={Boolean(player.me)} />
  );
  const profile = player.profile;
  const current = pages && puuid && pages.puuid === puuid ? pages : null;

  let body;
  if (player.status === "no_id") {
    body = (
      <div className="empty">
        <div className="empty-inner">
          <span className="pulse" aria-hidden="true" />
          <p>{t("history.noId")}</p>
          <button type="button" className="seg wide" onClick={onSettings}>
            {t("common.openSettings")}
          </button>
        </div>
      </div>
    );
  } else if (player.status === "error") {
    body = (
      <div className="empty">
        <div className="empty-inner notice-row">
          <p role="alert">{player.error}</p>
          <button type="button" className="seg wide" onClick={player.reload}>
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  } else if (!current || (current.loading && current.matches.length === 0)) {
    body = (
      <>
        <span className="loading-line" role="status">
          {t("history.loading")}
        </span>
        <RowsSkeleton n={6} />
      </>
    );
  } else if (current.error && current.matches.length === 0) {
    body = (
      <div className="empty">
        <div className="empty-inner notice-row">
          <p role="alert">{current.error}</p>
          <button type="button" className="seg wide" onClick={() => load(current.puuid, 0)}>
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  } else if (current.matches.length === 0) {
    body = <p className="empty">{t("history.empty")}</p>;
  } else {
    body = (
      <>
        <ul className="matches">
          {current.matches.map((m, i) => (
            <MatchRow key={m.matchId} match={m} puuid={current.puuid} catalog={catalog} index={i} />
          ))}
        </ul>
        <div className="more-row">
          {current.error && (
            <span className="reason" role="alert">
              {current.error}
            </span>
          )}
          {current.hasMore && (
            <button
              type="button"
              className="seg wide"
              disabled={current.loading}
              onClick={() => load(current.puuid, current.matches.length)}
            >
              {current.loading ? t("history.loadingMore") : t("history.more")}
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <main className="history">
      <div className="profile-bar">
        {search}
        {profile && player.status === "ready" && (
          <span className="history-who">
            <span className="label">{t("history.title")}</span>
            <span className="mono">
              {profile.gameName}#{profile.tagLine}
            </span>
          </span>
        )}
      </div>
      <div className="history-body">{body}</div>
    </main>
  );
}
