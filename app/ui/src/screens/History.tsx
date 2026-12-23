import Icon from "../components/Icon";
import { useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import MatchRow from "../components/profile/MatchRow";
import MatchDetail from "../components/match/MatchDetail";
import type { OpenMatch } from "../components/match/match-data";
import { lpDelta } from "../components/home/dash/dash-data";
import { useLp } from "../components/profile/useLp";
import FilterBar from "../components/filters/FilterBar";
import { QUEUE_IDS, useFilters } from "../filters";
import EmptyBox from "../components/page/EmptyBox";
import { sameId } from "../components/search/recent";
import PageHead from "../components/page/PageHead";
import Skel from "../components/Skeleton";
import { t } from "../i18n";
import type { Catalog } from "../generated/Catalog";
import type { MatchScores } from "../generated/MatchScores";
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
  onNavigate(tab: string): void;
  match: OpenMatch | null;
  onMatch(match: OpenMatch | null): void;
}

/** Détail d'une partie : rang actuel et LP ne concernent que le joueur dont le profil est chargé. */
function Detail({ open, player, catalog, onSearch, onNavigate, onMatch }: { open: OpenMatch } & Pick<Props, "player" | "catalog" | "onSearch" | "onNavigate" | "onMatch">) {
  const lp = useLp(open.puuid);
  const profile = player.profile?.puuid === open.puuid ? player.profile : null;
  const queueId = open.match.queueId;
  return (
    <main className="page history">
      <MatchDetail
        key={open.match.matchId}
        open={open}
        catalog={catalog}
        rank={(queueId === 420 ? profile?.solo : queueId === 440 ? profile?.flex : null) ?? null}
        lp={lp && "points" in lp ? lpDelta(open.match, open.puuid, lp.points) : null}
        onBack={() => onMatch(null)}
        onPlayer={(id) => {
          onSearch(id);
          onNavigate("profile");
        }}
      />
    </main>
  );
}

/** Résultat du joueur dans la partie ; `null` s'il n'y figure pas ou si elle est annulée. */
function won(m: MatchSummary, puuid: string): boolean | null {
  const me = m.participants.find((p) => p.puuid === puuid);
  return me && !m.remake ? me.win : null;
}

interface Pages {
  puuid: string;
  queue: number | null;
  matches: MatchSummary[];
  scores: MatchScores[];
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

export default function History({ player, catalog, onSearch, onBack, onSettings, onNavigate, match, onMatch }: Props) {
  const bridge = useBridge();
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
  const [pages, setPages] = useState<Pages | null>(null);
  // File : demandée à Riot (recharge). Champion et résultat : filtrent les parties déjà chargées.
  const filters = useFilters();
  const { champion, result } = filters;
  const ids = QUEUE_IDS[filters.queue];
  // Une seule file : demandée au serveur ; « Normale » (plusieurs identifiants) : filtrée ici sur l'historique complet.
  const queue = ids && ids.length === 1 ? ids[0]! : null;
  // Au retour du détail, la ligne consultée reprend le focus (et revient à l'écran).
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (match) opened.current = match.match.matchId;
    else if (opened.current) {
      document.querySelector<HTMLElement>(`[data-match="${CSS.escape(opened.current)}"]`)?.focus();
      opened.current = null;
    }
  }, [match]);

  const load = (who: string, start: number, q: number | null) => {
    setPages((p) =>
      p && p.puuid === who && p.queue === q
        ? { ...p, loading: true, error: "" }
        : { puuid: who, queue: q, matches: [], scores: [], hasMore: false, loading: true, error: "" },
    );
    bridge
      .getHistory(who, start, q)
      .then((page) =>
        setPages((p) => {
          if (!p || p.puuid !== who || p.queue !== q) return p;
          const seen = new Set(p.matches.map((m) => m.matchId));
          const fresh = page.matches.filter((m) => !seen.has(m.matchId));
          // Newest first, whatever the page: a game played since the last load
          // (page 0 fetched again) goes on top, not at the bottom.
          const matches = [...p.matches, ...fresh].sort((a, b) => b.gameCreation - a.gameCreation);
          return {
            ...p,
            matches,
            scores: [...p.scores.filter((x) => !(page.scores ?? []).some((n) => n.matchId === x.matchId)), ...(page.scores ?? [])],
            hasMore: page.hasMore,
            loading: false,
          };
        }),
      )
      .catch((err: unknown) => {
        console.error("get_history", err);
        setPages((p) =>
          p && p.puuid === who && p.queue === q ? { ...p, loading: false, error: profileErrorText(err) } : p,
        );
      });
  };

  // Champion et résultat sont ceux d'un joueur : un autre joueur affiché les remet à zéro.
  const shownPuuid = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!puuid) return;
    if (shownPuuid.current !== undefined && shownPuuid.current !== puuid) {
      filters.setChampion("");
      filters.setResult("all");
    }
    shownPuuid.current = puuid;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puuid]);
  useEffect(() => {
    if (puuid) load(puuid, 0, queue);
    // `load` ne dépend que du bridge.
  }, [bridge, puuid, queue]);

  // On cherche un joueur avec la recherche du haut ; ici, seulement le retour à mon historique.
  const search = player.friend && player.me && !sameId(player.me.riotId, player.friend) && (
    <button type="button" className="seg back" onClick={onBack}>
      {t("search.back")}
    </button>
  );
  const profile = player.profile;
  const current = pages && puuid && pages.puuid === puuid && pages.queue === queue ? pages : null;
  const champions = current
    ? [...new Set(current.matches.flatMap((m) => m.participants.filter((p) => p.puuid === puuid).map((p) => p.championName)))].sort()
    : [];
  const shown = current
    ? current.matches.filter((m) => {
        if (ids && ids.length > 1 && !ids.includes(m.queueId)) return false;
        if (champion && !m.participants.some((p) => p.puuid === puuid && p.championName === champion)) return false;
        if (result === "all") return true;
        return won(m, current.puuid) === (result === "win");
      })
    : [];

  let body;
  if (player.status === "no_id") {
    body = (
      <EmptyBox pulse>
        <p>{t("history.noId")}</p>
        <button type="button" className="seg wide" onClick={onSettings}>
          {t("common.openSettings")}
        </button>
      </EmptyBox>
    );
  } else if (player.status === "error") {
    body = (
      <EmptyBox>
        <p role="alert">{player.error}</p>
        <button type="button" className="seg wide" onClick={player.reload}>
          {t("common.retry")}
        </button>
      </EmptyBox>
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
      <EmptyBox>
        <p role="alert">{current.error}</p>
        <button type="button" className="seg wide" onClick={() => load(current.puuid, 0, current.queue)}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  } else if (current.matches.length === 0) {
    body = (
      <EmptyBox>
        <p>{t("history.empty")}</p>
      </EmptyBox>
    );
  } else {
    const rows =
      shown.length === 0 ? (
        <p className="page-empty">{ids && ids.length > 1 && current.hasMore ? t("history.filter.noneMore") : t("history.filter.none")}</p>
      ) : (
        <ul className="matches">
          {shown.map((m, i) => (
            <MatchRow
              key={m.matchId}
              match={m}
              puuid={current.puuid}
              catalog={catalog}
              index={i}
              scores={current.scores.find((x) => x.matchId === m.matchId)?.players}
              onOpen={() => onMatch({ match: m, puuid: current.puuid, scores: current.scores.find((x) => x.matchId === m.matchId)?.players })}
            />
          ))}
        </ul>
      );
    body = (
      <>
        {rows}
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
              onClick={() => load(current.puuid, current.matches.length, current.queue)}
            >
              {current.loading ? t("history.loadingMore") : t("history.more")}
            </button>
          )}
        </div>
      </>
    );
  }

  // La liste chargée reste en mémoire pendant qu'une partie est ouverte.
  if (match) {
    return <Detail open={match} player={player} catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} onMatch={onMatch} />;
  }

  return (
    <main className="page history">
      <PageHead icon={<Icon name="history" size={22} />} title={t("tab.history")} subtitle={t("page.history.sub")}>
        {profile && player.status === "ready" && (
          <span className="history-who">
            <span className="mono">
              {profile.gameName}#{profile.tagLine}
            </span>
          </span>
        )}
      </PageHead>
      <div className="filterbar">
        {search}
        {player.status === "ready" && <FilterBar champions={champions} />}
      </div>
      <div className="history-body">{body}</div>
    </main>
  );
}
