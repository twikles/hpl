import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import MatchRow from "../components/profile/MatchRow";
import PlayerSearch from "../components/profile/PlayerSearch";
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
}

/** Files proposées ; l'identifiant est celui du `queue=` de match-v5. */
const QUEUE_FILTERS: { id: number; label: string }[] = [
  { id: 420, label: t("queue.soloDuo") },
  { id: 440, label: t("queue.flex") },
  { id: 450, label: "ARAM" },
  { id: 400, label: t("queue.normal") },
  { id: 430, label: t("queue.blind") },
];

type ResultFilter = "all" | "win" | "loss";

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

export default function History({ player, catalog, onSearch, onBack, onSettings }: Props) {
  const bridge = useBridge();
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
  const [pages, setPages] = useState<Pages | null>(null);
  // File : demandée à Riot (recharge). Champion et résultat : filtrent les parties déjà chargées.
  const [queue, setQueue] = useState<number | null>(null);
  const [champion, setChampion] = useState("");
  const [result, setResult] = useState<ResultFilter>("all");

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

  useEffect(() => {
    // Les champions listés dépendent des parties chargées : repartir de zéro.
    setChampion("");
    setResult("all");
    if (puuid) load(puuid, 0, queue);
    // `load` ne dépend que du bridge.
  }, [bridge, puuid, queue]);

  const search = (
    <PlayerSearch friend={player.friend} onSearch={onSearch} onBack={onBack} canGoBack={Boolean(player.me)} />
  );
  const profile = player.profile;
  const current = pages && puuid && pages.puuid === puuid && pages.queue === queue ? pages : null;
  const champions = current
    ? [...new Set(current.matches.flatMap((m) => m.participants.filter((p) => p.puuid === puuid).map((p) => p.championName)))].sort()
    : [];
  const shown = current
    ? current.matches.filter((m) => {
        if (champion && !m.participants.some((p) => p.puuid === puuid && p.championName === champion)) return false;
        if (result === "all") return true;
        return won(m, current.puuid) === (result === "win");
      })
    : [];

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
          <button type="button" className="seg wide" onClick={() => load(current.puuid, 0, current.queue)}>
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  } else if (current.matches.length === 0) {
    body = <p className="empty">{t("history.empty")}</p>;
  } else {
    const rows =
      shown.length === 0 ? (
        <p className="empty">{t("history.filter.none")}</p>
      ) : (
        <ul className="matches">
          {shown.map((m, i) => (
            <MatchRow key={m.matchId} match={m} puuid={current.puuid} catalog={catalog} index={i} scores={current.scores.find((x) => x.matchId === m.matchId)?.players} />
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
      {player.status === "ready" && (
        <div className="history-filters" role="group" aria-label={t("history.filters")}>
          <select
            className="text-input"
            aria-label={t("history.filter.queue")}
            value={queue ?? ""}
            onChange={(e) => setQueue(e.target.value === "" ? null : Number(e.target.value))}
          >
            <option value="">{t("history.filter.allQueues")}</option>
            {QUEUE_FILTERS.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
              </option>
            ))}
          </select>
          <select
            className="text-input"
            aria-label={t("history.filter.champion")}
            value={champion}
            onChange={(e) => setChampion(e.target.value)}
          >
            <option value="">{t("history.filter.allChampions")}</option>
            {champions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            className="text-input"
            aria-label={t("history.filter.result")}
            value={result}
            onChange={(e) => setResult(e.target.value as ResultFilter)}
          >
            <option value="all">{t("history.filter.allResults")}</option>
            <option value="win">{t("history.filter.wins")}</option>
            <option value="loss">{t("history.filter.losses")}</option>
          </select>
        </div>
      )}
      <div className="history-body">{body}</div>
    </main>
  );
}
