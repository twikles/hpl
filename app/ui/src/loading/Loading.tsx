import { useCallback, useEffect, useState } from "react";
import type { Bridge } from "../bridge";
import GameIcon from "../components/GameIcon";
import { count, initials } from "../format";
import type { Catalog } from "../generated/Catalog";
import type { LoadingPlayer } from "../generated/LoadingPlayer";
import type { LoadingRecord } from "../generated/LoadingRecord";
import type { LoadingScreen } from "../generated/LoadingScreen";
import { plural, t } from "../i18n";
import { useCatalog } from "../player";
import { championImage, championName, profileErrorText, queueName, rankLabel, tierKey } from "../profile-format";
import PlayerRead from "../components/live/PlayerRead";
import { useLiveTags } from "../components/live/useLiveTags";
import type { LiveTags } from "../generated/LiveTags";
import "./loading.css";

const RETRY_MS = 20_000;
/** La partie n'apparaît pas tout de suite chez Riot : quelques essais. */
const NOT_FOUND_RETRIES = 5;
const PARTIAL_RETRIES = 2;
const BLUE = 100;

type Status =
  | { kind: "searching" }
  | { kind: "gaveUp" }
  | { kind: "noRiotId" }
  | { kind: "error"; message: string };

interface Loaded {
  data: LoadingScreen | null;
  me: string;
  status: Status;
}

/** Riot ID → profil → partie en cours, avec les nouveaux essais prévus. */
function useLoadingScreen(bridge: Bridge): Loaded & { retry: () => void } {
  const [state, setState] = useState<Loaded>({ data: null, me: "", status: { kind: "searching" } });
  const [run, setRun] = useState(0);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let puuid = "";
    let missed = 0;
    let partial = 0;
    let shown = false;
    const later = () => {
      timer = setTimeout(() => void load(), RETRY_MS);
    };
    const fail = (status: Status) => setState((s) => ({ ...s, status }));
    const load = async () => {
      try {
        if (!puuid) {
          const id = await bridge.getMyRiotId();
          if (!alive) return;
          if (!id) return fail({ kind: "noRiotId" });
          const profile = await bridge.getProfile(id.riotId.gameName, id.riotId.tagLine);
          if (!alive) return;
          puuid = profile.puuid;
        }
        const data = await bridge.getLoadingScreen(puuid);
        if (!alive) return;
        shown = true;
        setState({ data, me: puuid, status: { kind: "searching" } });
        if (data.partial && partial < PARTIAL_RETRIES) {
          partial += 1;
          later();
        }
      } catch (err) {
        if (!alive) return;
        // Un essai de complément raté : on garde ce qui est affiché.
        if (shown) {
          if (partial < PARTIAL_RETRIES) {
            partial += 1;
            later();
          }
          return;
        }
        if (err === "not_found" && puuid) {
          if (missed >= NOT_FOUND_RETRIES) return fail({ kind: "gaveUp" });
          missed += 1;
          return later();
        }
        console.error("get_loading_screen", err);
        fail({ kind: "error", message: profileErrorText(err) });
      }
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, run]);

  const retry = useCallback(() => {
    setState({ data: null, me: "", status: { kind: "searching" } });
    setRun((n) => n + 1);
  }, []);
  return { ...state, retry };
}

/** « 9 victoires sur 16 analysées (57 parties) » : jamais un taux sur `games`. */
function recordText(r: LoadingRecord): string {
  const games = count(r.games);
  if (r.games === 0) return r.complete ? t("loading.noGame") : t("loading.unknown");
  const many = plural(r.games);
  if (r.analyzed === 0) return t(many ? "loading.noneAnalyzedMany" : "loading.noneAnalyzedOne", { games });
  // Tout est analysé mais la période est incomplète : la liste de Riot a été coupée.
  const capped = !r.complete && r.analyzed === r.games;
  const total = t(capped ? "loading.atLeast" : many ? "loading.gamesMany" : "loading.gamesOne", { games });
  const key = !plural(r.analyzed) ? "loading.recordSingle" : plural(r.wins) ? "loading.recordMany" : "loading.recordOne";
  return t(key, {
    wins: count(r.wins),
    analyzed: count(r.analyzed),
    total,
  });
}

function Period({ label, record }: { label: string; record: LoadingRecord | null }) {
  return (
    <div className="ld-period">
      <dt>{label}</dt>
      <dd>
        {record ? recordText(record) : <span className="muted">{t("loading.unknown")}</span>}
        {record && !record.complete && <span className="ld-flag">{t("loading.incomplete")}</span>}
      </dd>
    </div>
  );
}

function Rank({ player }: { player: LoadingPlayer }) {
  if (!player.rankKnown) return <span className="ld-rank muted">{t("loading.rankUnknown")}</span>;
  const solo = player.solo;
  if (!solo) return <span className="ld-rank muted">{t("loading.unranked")}</span>;
  return (
    <span className={`ld-rank tier-${tierKey(solo.tier)}`}>
      {t("loading.rank", { rank: rankLabel(solo.tier, solo.division), lp: count(solo.lp) })}
    </span>
  );
}

function Player({ player, tags, catalog, me }: { player: LoadingPlayer; tags: LiveTags | null; catalog: Catalog | null; me: boolean }) {
  const champion = championName(catalog, player.championId, "");
  const read = player.hidden ? undefined : tags?.players.find((x) => x.puuid === player.puuid);
  const name = player.hidden ? t("loading.hidden") : (player.riotId?.gameName ?? t("common.unknown"));
  return (
    <li className={`ld-player${me ? " ld-me" : ""}`}>
      <GameIcon
        src={championImage(catalog, player.championId, "")}
        className="ld-champ"
        fallback={
          <span className="ld-champ" aria-hidden="true">
            {initials(champion)}
          </span>
        }
      />
      <div className="ld-body">
        <p className="ld-head">
          <span className="ld-name">{name}</span>
          {me && <span className="ld-flag ld-you">{t("loading.you")}</span>}
          <span className="ld-champion muted">{champion}</span>
          {!player.hidden && <Rank player={player} />}
        </p>
        {!player.hidden && (
          <dl className="ld-records">
            <Period label={t("loading.days3")} record={player.days3} />
            <Period label={t("loading.days30")} record={player.days30} />
          </dl>
        )}
        {read && <PlayerRead read={read} champion={champion} />}
      </div>
    </li>
  );
}

function Teams({ data, me, tags, catalog }: { data: LoadingScreen; me: string; tags: LiveTags | null; catalog: Catalog | null }) {
  const mine = data.players.find((p) => !!me && p.puuid === me)?.teamId;
  const sides = [...new Set(data.players.map((p) => p.teamId))].sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a - b));
  const label = (team: number) => {
    if (mine !== undefined) return t(team === mine ? "loading.yourTeam" : "loading.enemyTeam");
    return t(team === BLUE ? "loading.blueTeam" : "loading.redTeam");
  };
  return (
    <div className="ld-teams">
      {sides.map((team) => (
        <section key={team} aria-label={label(team)} data-side={team === BLUE ? "blue" : "red"}>
          <h2>{label(team)}</h2>
          <ul>
            {data.players
              .filter((p) => p.teamId === team)
              .map((p, i) => (
                <Player key={p.puuid || `hidden-${i}`} player={p} tags={tags} catalog={catalog} me={!!me && p.puuid === me} />
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const STATUS_TEXT = {
  searching: t("loading.searching"),
  gaveUp: t("loading.gaveUp"),
  noRiotId: t("loading.noRiotId"),
};

/** Contenu de la fenêtre `loading` : rangs et bilans solo/duo, sans conseil. */
export default function Loading({ bridge }: { bridge: Bridge }) {
  const { data, me, status, retry } = useLoadingScreen(bridge);
  const catalog = useCatalog(bridge, true);
  const tags = useLiveTags(bridge, me, data && !data.custom ? data.gameId : undefined);
  const message = data
    ? data.custom
      ? t("loading.custom")
      : data.partial
        ? t("loading.partial")
        : t("loading.ready")
    : status.kind === "error"
      ? status.message
      : STATUS_TEXT[status.kind];
  return (
    <main className="ld">
      <header className="ld-top">
        <h1>{t("loading.title")}</h1>
        {data && <span className="muted">{queueName(data.queueId)}</span>}
        <span className="ld-note muted">{t("loading.soloDuoOnly")}</span>
      </header>
      {/* Toujours présent : les changements d'état sont annoncés. */}
      <p className={!data || data.custom ? "ld-status ld-empty" : data.partial ? "ld-status muted" : "sr-only"} role="status">
        {message}
      </p>
      {!data && status.kind !== "searching" && (
        <button type="button" className="st-btn primary ld-retry" onClick={retry}>
          {t("loading.retry")}
        </button>
      )}
      {data && !data.custom && <Teams data={data} me={me} tags={tags} catalog={catalog} />}
    </main>
  );
}
