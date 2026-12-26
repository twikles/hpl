import useAutoLoad from "./useAutoLoad";
import type { Catalog } from "../../generated/Catalog";
import type { LpGame } from "../../generated/LpGame";
import type { LpPoint } from "../../generated/LpPoint";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { t } from "../../i18n";
import { MatchLine } from "../../scene/Matches";
import { since, endedAt } from "../../profile-format";
import { AUTO_LOAD_MAX } from "./usePlayerHistory";

interface Props {
  matches: MatchSummary[];
  /** Toutes les parties chargées, filtres ignorés. */
  loaded: number;
  scores: MatchScores[];
  puuid: string;
  catalog: Catalog | null;
  points: readonly LpPoint[] | null;
  lpGames?: readonly LpGame[];
  loading: boolean;
  error: string;
  hasMore: boolean;
  onMore(): void;
  onRetry(): void;
  onOpen(match: MatchSummary): void;
}

/** Liste compacte des parties ; les plus anciennes arrivent en défilant. */
export default function ProfileHistory(props: Props) {
  const { matches, loaded, scores, puuid, catalog, points, lpGames, loading, error, hasMore, onMore, onRetry, onOpen } = props;
  const end = useAutoLoad(hasMore && !loading && !error && loaded < AUTO_LOAD_MAX, onMore);

  return (
    <section className="phist" aria-label={t("profile.games")}>
      <div className="phist-scroll">
        {matches.length === 0 && !loading && !error && <p className="dbox-empty">{t("history.filter.none")}</p>}
        {matches.length > 0 && (
          <ul aria-label={t("profile.games")}>
            {matches.map((m) => {
              const p = m.participants.find((x) => x.puuid === puuid);
              if (!p) return null;
              return (
                <li key={m.matchId}>
                  <MatchLine match={m} me={p} scores={scores} lp={points ?? []} lpGames={lpGames} catalog={catalog} when={since(endedAt(m), Date.now())} onOpen={() => onOpen(m)} />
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
