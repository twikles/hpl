// L'écran d'après-partie : bannière, scores, fil de la partie, mission, moyenne.
import { useEffect, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { RankedEntry } from "../../generated/RankedEntry";
import type { RiotId } from "../../generated/RiotId";
import { numberFormat, t, type TKey } from "../../i18n";
import { championName, duration, queueName, since, thousands } from "../../profile-format";
import Art from "../home/dash/Art";
import { centeredOf } from "../home/dash/dash-data";
import { duelGaps } from "../match/duel";
import MatchDetail from "../match/MatchDetail";
import type { OpenMatch } from "../match/match-data";
import { champOf } from "../match/parts";
import TimelineGate from "../match/Timeline";
import { useOnDemand } from "../match/useOnDemand";
import { championAverages, phrase, type AverageId } from "./figures";
import { forgetMission, MIN_GAMES, mission, missionGames, missionVerdict, saveMission } from "./mission";
import ScoreRows from "./ScoreRows";
import Thread from "./Thread";

const one = numberFormat({ maximumFractionDigits: 1 });

interface Props {
  open: OpenMatch;
  /** Parties récentes du joueur, déjà chargées : aucune n'est redemandée. */
  history: readonly MatchSummary[];
  catalog: Catalog | null;
  tier: string | null;
  lp: number | null;
  /** LP estimés entre deux relevés : écrits avec « ≈ ». */
  lpApprox?: boolean;
  /** Rang actuel du joueur dans la file, pour le tableau détaillé. */
  rank?: RankedEntry | null;
  /** La partie n'est pas la dernière : la mission est dite « de cette partie ». */
  past?: boolean;
  onPlayer(id: RiotId): void;
  /** Faux quand `history` ne montre qu'une file : la mission gardée n'est pas touchée. */
  keep?: boolean;
  /** Faux pendant la sélection ou la partie suivante : aucun conseil à l'écran. */
  coaching?: boolean;
  /** Actions et précisions écrites en pied d'écran. */
  footer?: ReactNode;
}

function Head({ title, aside }: { title: TKey; aside?: string }) {
  return (
    <div className="pg-title">
      <h2>{t(title)}</h2>
      {aside && <span className="muted">{aside}</span>}
    </div>
  );
}

const EARLY_RETRY_MS = 20_000;
const EARLY_RETRIES = 9;

/** Morts avant 10 minutes des parties de la mission ; redemandées tant que le
 * serveur lit des chronologies. Un serveur trop ancien ne donne rien. */
function useEarlyDeaths(puuid: string, ids: string[]) {
  const bridge = useBridge();
  const early = useOnDemand(ids.length > 0, () => bridge.getEarlyDeaths(puuid, ids));
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!early.data?.pending || early.loading || tries >= EARLY_RETRIES) return;
    const timer = setTimeout(() => {
      setTries(tries + 1);
      early.retry();
    }, EARLY_RETRY_MS);
    return () => clearTimeout(timer);
  }, [early.data, early.loading, tries]);
  return early.data;
}

function Mission({ history, puuid, ids, current, past, keep }: { history: readonly MatchSummary[]; puuid: string; ids: string[]; current: string; past: boolean; keep: boolean }) {
  const next = mission(history, puuid, useEarlyDeaths(puuid, ids), current);
  const top = Math.max(1, ...(next?.games.map((g) => g.value) ?? []));
  // La prochaine mission est rappelée avant la partie suivante ; une partie rouverte ne la change pas.
  const id = next?.id;
  const at = Math.max(0, ...history.filter((m) => ids.includes(m.matchId)).map((m) => m.gameCreation));
  const enough = ids.length >= MIN_GAMES;
  const mine = history.flatMap((m) => m.participants).find((p) => p.puuid === puuid);
  const gameName = mine?.gameName ?? "";
  const tagLine = mine?.tagLine ?? "";
  useEffect(() => {
    if (past || !keep || !gameName) return;
    if (id) saveMission({ gameName, tagLine }, id, at);
    else if (enough) forgetMission({ gameName, tagLine }, at);
  }, [past, keep, gameName, tagLine, id, at, enough]);
  return (
    <section>
      <Head title="postgame.mission" aside={past ? t("postgame.asOf") : undefined} />
      {!next ? (
        <p className="muted">{t("postgame.noMission")}</p>
      ) : (
        <>
          <p className="pg-goal">{t(`postgame.mission.${next.id}` as TKey)}</p>
          <p className="muted pg-why">{t(`postgame.missed.${next.id}` as TKey, { n: next.missed, of: next.of })}</p>
          <div className="pg-bars" role="img" aria-label={t(`postgame.values.${next.id}` as TKey, { n: next.of, values: next.games.map((g) => one.format(g.value)).join(", ") })}>
            {next.games.map((g, i) => (
              <span key={g.matchId} className={i === next.games.length - 1 ? "last" : undefined} style={{ height: Math.max(4, (g.value / top) * 52) }} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Averages({ open, history, catalog }: Pick<Props, "open" | "history" | "catalog">) {
  const found = championAverages(open.match, history, open.puuid);
  const show = (id: AverageId, v: number) => (id === "damage" ? thousands(Math.round(v)) : one.format(v));
  return (
    <section>
      <Head title="postgame.average" aside={found ? t("postgame.on", { champion: championName(catalog, found.championId, found.championName) }) : undefined} />
      {!found ? (
        <p className="muted">{t("postgame.noAverage")}</p>
      ) : (
        <ul className="pg-average">
          {found.rows.map((r) => (
            <li key={r.id}>
              <span>{t(`postgame.row.${r.id}` as TKey)}</span>
              <strong className={r.good === null ? undefined : r.good ? "good" : "bad"}>
                {r.above !== null && <span aria-hidden="true">{r.above ? "\u25B2 " : "\u25BC "}</span>}
                <span className="sr-only">{t(r.above === null ? "postgame.same" : r.above ? "postgame.above" : "postgame.below")} </span>
                {show(r.id, r.mine)}
              </strong>
              <span className="muted">{t("postgame.avg", { n: show(r.id, r.average) })}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function PostGame({ open, history, catalog, tier, lp, onPlayer, footer, coaching = true, lpApprox = false, rank = null, past = false, keep = true }: Props) {
  const bridge = useBridge();
  const { match, puuid } = open;
  const timeline = useOnDemand(true, () => bridge.getMatchTimeline(match.matchId));
  const [more, setMore] = useState(false);
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  const champion = champOf(me, catalog);
  const gap = me.role ? duelGaps(match, timeline.data, puuid, me.role)?.rows[0] : undefined;
  const said = phrase(match, puuid, gap?.at15 ?? gap?.at10 ?? null);
  const ids = missionGames(history);
  const kept = coaching ? missionVerdict(history, puuid, match) : null;
  const result = match.remake ? "recap.remake" : me.win ? "match.win" : "match.loss";
  return (
    <>
      <header className={`pg-hero ${match.remake ? "remake" : me.win ? "win" : "loss"}`}>
        <Art className="pg-art" src={centeredOf(catalog, me.championId, me.championName)} />
        <div>
          <h1>{t(result)}</h1>
          <p className="pg-meta">
            {[queueName(match.queueId), duration(match.durationS), since(match.gameCreation, Date.now())].join(" · ")}
            {lp !== null && ` · ${lpApprox ? "\u2248 " : ""}${lp > 0 ? "+" : "\u2212"}${Math.abs(lp)} LP`}
          </p>
          <p className="pg-phrase">
            {t("postgame.line", { champion, kda: `${me.kills} / ${me.deaths} / ${me.assists}` })}
            {said && ` ${t(`postgame.phrase.${said}` as TKey)}`}
          </p>
          {kept && (
            <p className={`pg-kept ${kept.held ? "held" : "missed"}`}>
              <span aria-hidden="true">{kept.held ? "\u2713 " : "\u2715 "}</span>
              {t(kept.held ? "postgame.held" : "postgame.notHeld", { goal: t(`postgame.mission.${kept.id}` as TKey) })}
            </p>
          )}
        </div>
      </header>
      <div className="pg-body">
        <section className="pg-scores">
          <Head title="game.tab.scoreboard" aside={t("postgame.scoreAside")} />
          <ScoreRows match={match} puuid={puuid} catalog={catalog} onPlayer={onPlayer} />
        </section>
        {!match.remake && coaching && (
          <>
            <section className="pg-thread">
              <Head title="postgame.thread" aside={t("postgame.threadAside")} />
              <TimelineGate timeline={timeline} players={match.participants.length}>
                {(data) => <Thread match={match} puuid={puuid} data={data} catalog={catalog} />}
              </TimelineGate>
            </section>
            <div className="pg-pair">
              <Mission key={`${puuid}:${ids.join()}`} history={history} puuid={puuid} ids={ids} current={match.matchId} past={past} keep={keep} />
              <Averages open={open} history={history} catalog={catalog} />
            </div>
          </>
        )}
        <div className="pg-foot">
          <button type="button" className="seg" aria-expanded={more} onClick={() => setMore(!more)}>
            {t("postgame.more")}
          </button>
          {footer}
        </div>
        {more && <MatchDetail bare initialView="duel" timeline={timeline} open={open} catalog={catalog} rank={rank} tier={tier} lp={lp} lpApprox={lpApprox} onPlayer={onPlayer} />}
      </div>
    </>
  );
}
