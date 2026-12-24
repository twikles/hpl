import type { SettingsPage } from "../settings-pages";
import Icon from "../components/Icon";
import { useEffect, useRef } from "react";
import MatchRow from "../components/profile/MatchRow";
import useAutoLoad from "../components/profile/useAutoLoad";
import { AUTO_LOAD_MAX, usePlayerHistory } from "../components/profile/usePlayerHistory";
import MatchDetail from "../components/match/MatchDetail";
import { inGame, onRift } from "../components/postgame/moments";
import MatchCopy from "../components/postgame/MatchCopy";
import PostGame from "../components/postgame/PostGame";
import type { OpenMatch } from "../components/match/match-data";
import { matchLp } from "../components/home/dash/dash-data";
import { useLp } from "../components/profile/useLp";
import FilterBar from "../components/filters/FilterBar";
import { QUEUE_IDS, useFilters } from "../filters";
import EmptyBox from "../components/page/EmptyBox";
import { sameId } from "../components/search/recent";
import PageHead from "../components/page/PageHead";
import Skel from "../components/Skeleton";
import { t } from "../i18n";
import type { AppState } from "../generated/AppState";
import type { Catalog } from "../generated/Catalog";
import type { MatchSummary } from "../generated/MatchSummary";
import type { RiotId } from "../generated/RiotId";
import type { PlayerView } from "../player";

interface Props {
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(page?: SettingsPage): void;
  onNavigate(tab: string): void;
  match: OpenMatch | null;
  onMatch(match: OpenMatch | null): void;
  state: AppState | null;
}

/** En deçà, les parties d'avant sont trop peu pour la mission et la moyenne. */
const BEFORE_WANTED = 10;

type DetailProps = { open: OpenMatch; history: readonly MatchSummary[] } & { keep: boolean } & Pick<Props, "player" | "catalog" | "state" | "onSearch" | "onNavigate" | "onMatch">;

/** Détail d'une partie : rang actuel et LP ne concernent que le joueur dont le profil est chargé.
 * Sur la Faille, c'est l'écran d'après-partie ; les autres files gardent le détail ordinaire. */
function Detail({ open, history, keep, player, catalog, state, onSearch, onNavigate, onMatch }: DetailProps) {
  const lp = useLp(open.puuid);
  const profile = player.profile?.puuid === open.puuid ? player.profile : null;
  const queueId = open.match.queueId;
  const change = lp && "points" in lp ? matchLp(open.match, open.puuid, lp.points, lp.games) : null;
  const rank = (queueId === 420 ? profile?.solo : queueId === 440 ? profile?.flex : null) ?? null;
  const openPlayer = (id: RiotId) => {
    onSearch(id);
    onNavigate("profile");
  };
  const rift = onRift(queueId);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), [rift, open.match.matchId]);
  if (!rift)
    return (
      <main className="page history">
        <MatchDetail key={open.match.matchId} open={open} catalog={catalog} rank={rank} lp={change?.delta ?? null} lpApprox={change?.approx} onBack={() => onMatch(null)} onPlayer={openPlayer} />
      </main>
    );
  return (
    <main className="page history postgame" aria-label={t("tab.history")}>
      <button ref={back} type="button" className="gd-back pg-back" onClick={() => onMatch(null)}>
        {t("game.back")}
      </button>
      <PostGame
        key={open.match.matchId}
        open={open}
        // La partie ouverte et ce qui la précède : les suivantes n'existaient pas encore.
        history={[open.match, ...history.filter((m) => m.matchId !== open.match.matchId && open.match.gameCreation >= m.gameCreation)]}
        past={history.some((m) => m.gameCreation > open.match.gameCreation)}
        keep={keep}
        catalog={catalog}
        rank={rank}
        tier={profile?.solo?.tier ?? null}
        lp={change?.delta ?? null}
        lpApprox={change?.approx}
        onPlayer={openPlayer}
        coaching={!inGame(state?.phase)}
        footer={<MatchCopy open={open} catalog={catalog} />}
      />
    </main>
  );
}

/** Résultat du joueur dans la partie ; `null` s'il n'y figure pas ou si elle est annulée. */
function won(m: MatchSummary, puuid: string): boolean | null {
  const me = m.participants.find((p) => p.puuid === puuid);
  return me && !m.remake ? me.win : null;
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

export default function History({ player, catalog, onSearch, onBack, onSettings, onNavigate, match, onMatch, state }: Props) {
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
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

  const history = usePlayerHistory(puuid ?? "", queue);
  // La suite arrive en défilant ; au-delà de la limite ou après une erreur, c'est au bouton.
  const end = useAutoLoad(history.hasMore && !history.loading && !history.error && history.matches.length < AUTO_LOAD_MAX, history.loadMore);

  // Partie ancienne ouverte : charger ce qui la précède, une page à la fois.
  const mine = match?.puuid === puuid ? match : null;
  const before = mine ? history.matches.filter((m) => mine.match.gameCreation > m.gameCreation).length : BEFORE_WANTED;
  // Une page sans aucune partie nouvelle : ne pas la redemander sans fin.
  const askedAt = useRef("");
  useEffect(() => {
    const at = `${mine?.match.matchId} ${history.matches.length}`;
    if (BEFORE_WANTED > before && history.hasMore && !history.loading && !history.error && askedAt.current !== at) {
      askedAt.current = at;
      history.loadMore();
    }
    // `loadMore` change à chaque rendu : seuls ces états décident d'une nouvelle page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [before, history.hasMore, history.loading, history.error]);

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
  // On cherche un joueur avec la recherche du haut ; ici, seulement le retour à mon historique.
  const search = player.friend && player.me && !sameId(player.me.riotId, player.friend) && (
    <button type="button" className="seg back" onClick={onBack}>
      {t("search.back")}
    </button>
  );
  const profile = player.profile;
  const current = puuid ? { ...history, puuid } : null;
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

  // Champion et résultat d'abord ; s'il ne reste que la file « Normale », c'est elle qu'on retire.
  const clearFilters = () => {
    if (champion || result !== "all") {
      filters.setChampion("");
      filters.setResult("all");
    } else filters.setQueue("all");
  };

  let body;
  if (player.status === "no_id") {
    body = (
      <EmptyBox pulse>
        <p>{t("history.noId")}</p>
        <button type="button" className="seg wide" onClick={() => onSettings("accounts")}>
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
        <button type="button" className="seg wide" onClick={current.retry}>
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
        <EmptyBox
          actions={
            <button type="button" className="seg wide" onClick={clearFilters}>
              {t("history.filter.clear")}
            </button>
          }
        >
          <p>{ids && ids.length > 1 && current.hasMore ? t("history.filter.noneMore") : t("history.filter.none")}</p>
        </EmptyBox>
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
        <div className="more-row" ref={end}>
          {current.error ? (
            <>
              <span className="reason" role="alert">
                {current.error}
              </span>
              <button type="button" className="seg wide" onClick={current.retry}>
                {t("common.retry")}
              </button>
            </>
          ) : (
            current.hasMore && (
              <button type="button" className="seg wide" aria-disabled={current.loading} aria-busy={current.loading || undefined} onClick={current.loadMore}>
                {current.loading ? t("history.loadingMore") : t("history.more")}
              </button>
            )
          )}
        </div>
      </>
    );
  }

  // La liste chargée reste en mémoire pendant qu'une partie est ouverte.
  if (match) {
    return <Detail keep={queue === null} open={match} history={match.puuid === puuid ? history.matches : []} player={player} catalog={catalog} state={state} onSearch={onSearch} onNavigate={onNavigate} onMatch={onMatch} />;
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
