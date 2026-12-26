import { STATS_ERROR_TEXT } from "../../format";
import type { AppState } from "../../generated/AppState";
import { t } from "../../i18n";

/** Tant que le build n'est pas là : le chargement, ou pourquoi il manque. */
export default function NoBuild({ state, onRetry }: { state: AppState; onRetry(): void }) {
  if (state.loading && !state.statsError)
    return (
      <div className="sx-skel" role="status" aria-label={t("runes.loading")}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className="skel" />
        ))}
      </div>
    );
  return (
    <div className="notice-row">
      <p className="notice" id="import-blocked" role={state.statsError ? "alert" : "status"}>
        {state.statsError ? STATS_ERROR_TEXT[state.statsError] : t("runes.noStats")}
      </p>
      {state.statsError && (
        <button type="button" className="seg" onClick={onRetry}>
          {t("common.retry")}
        </button>
      )}
    </div>
  );
}
