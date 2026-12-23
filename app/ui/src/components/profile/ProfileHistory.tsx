import { useEffect, useRef } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { LpPoint } from "../../generated/LpPoint";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { t } from "../../i18n";
import { csPerMin, duration, kdaRatio, queueName, since } from "../../profile-format";
import { lpDelta } from "../home/dash/dash-data";
import { ChampFace, Items, ScoreRing, SpellsRunes } from "../match/parts";
import { scoreOf } from "./score-format";
import { AUTO_LOAD_MAX } from "./usePlayerHistory";

interface Props {
  matches: MatchSummary[];
  /** Toutes les parties chargées, filtres ignorés. */
  loaded: number;
  scores: MatchScores[];
  puuid: string;
  catalog: Catalog | null;
  points: readonly LpPoint[] | null;
  loading: boolean;
  error: string;
  hasMore: boolean;
  onMore(): void;
  onRetry(): void;
  onOpen(match: MatchSummary): void;
}

/** Liste compacte des parties ; les plus anciennes arrivent en défilant. */
export default function ProfileHistory(props: Props) {
  const { matches, loaded, scores, puuid, catalog, points, loading, error, hasMore, onMore, onRetry, onOpen } = props;
  const end = useRef<HTMLDivElement>(null);
  const auto = hasMore && !loading && !error && loaded < AUTO_LOAD_MAX;
  useEffect(() => {
    const target = end.current;
    if (!auto || !target || typeof IntersectionObserver === "undefined") return;
    // La fenêtre du navigateur : la liste n'a pas de défilement à elle.
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onMore());
    watch.observe(target);
    return () => watch.disconnect();
  }, [auto, onMore]);

  return (
    <section className="dbox phist" aria-label={t("profile.games")}>
      <div className="phist-scroll">
        {matches.length === 0 && !loading && !error && <p className="dbox-empty">{t("history.filter.none")}</p>}
        {matches.length > 0 && (
          <ul aria-label={t("profile.games")}>
            {matches.map((m) => {
              const p = m.participants.find((x) => x.puuid === puuid);
              if (!p) return null;
              const score = scoreOf(scores, m.matchId, puuid);
              const lp = points ? lpDelta(m, puuid, points) : null;
              const outcome = m.remake ? "remake" : p.win ? "win" : "loss";
              return (
                <li key={m.matchId}>
                  <button type="button" className={`pmatch ${outcome}`} onClick={() => onOpen(m)}>
                    <span className="pmatch-when">
                      <span className="pmatch-result">
                        <strong>{m.remake ? t("match.remake") : p.win ? t("match.win") : t("match.loss")}</strong>{" "}
                      <span className="pmatch-time">{duration(m.durationS)}</span>
                      </span>
                      <small>{queueName(m.queueId)}</small>
                      <small>
                        {since(m.gameCreation, Date.now())}
                        {lp !== null && (
                          <b className={lp < 0 ? "down" : "up"}>
                            {" "}
                            {lp > 0 ? "+" : "−"}
                            {Math.abs(lp)} LP
                          </b>
                        )}
                      </small>
                    </span>
                    <ChampFace p={p} catalog={catalog} size={38} level />
                    <span className="pmatch-kda mono">
                      {p.kills} / {p.deaths} / {p.assists}
                      <small className="pmatch-ratio">
                        {p.deaths === 0 ? kdaRatio(p.kills, p.deaths, p.assists) : t("ladder.kda", { n: kdaRatio(p.kills, p.deaths, p.assists) })}
                      </small>
                    </span>
                    <span className="pmatch-cs mono">
                      {p.cs} CS
                      <small>{csPerMin(p.cs, m.durationS)}/min</small>
                    </span>
                    <SpellsRunes p={p} catalog={catalog} />
                    <Items items={p.items} catalog={catalog} />
                    <span className="pmatch-score">
                      {score && <ScoreRing score={score} size={32} />}
                      {score?.badge && <span className={`score-badge ${score.badge}`}>{t(score.badge === "mvp" ? "score.mvp" : "score.ace")}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={end} className="phist-end">
          {loading && (
            <span className="loading-line" role="status">
              {t("history.loading")}
            </span>
          )}
          {error && (
            <>
              <p role="alert">{error}</p>
              <button type="button" className="seg" onClick={onRetry}>
                {t("common.retry")}
              </button>
            </>
          )}
          {hasMore && !loading && !error && (
            <button type="button" className="seg" onClick={onMore}>
              {t("profile.more")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
