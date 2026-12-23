import { useEffect, useState } from "react";
import type { Activity } from "../bridge/activity";
import { t } from "../i18n";

/** Temps d'affichage minimal : une réponse immédiate ne fait pas clignoter. */
const SETTLE_MS = 250;

/** Fine barre en haut de la fenêtre, le temps que l'écran qu'on vient d'ouvrir reçoive ses données. */
/** Au-delà, on le dit et on propose de réessayer. */
const SLOW_MS = 10_000;

export default function TopProgress({ activity, screenKey, onRetry }: { activity: Activity; screenKey: string; onRetry?(): void }) {
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [loading, screenKey]);
  useEffect(() => {
    setLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    const check = () => {
      clearTimeout(timer);
      if (activity.pending() > 0) return;
      timer = setTimeout(() => {
        if (activity.pending() > 0) return;
        stop?.();
        setLoading(false);
      }, SETTLE_MS);
    };
    stop = activity.subscribe(check);
    check();
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [activity, screenKey]);
  if (!loading) return null;
  return (
    <>
      <div className="top-progress" role="progressbar" aria-label={t("common.loading")} />
      {slow && onRetry && (
        <div className="slow-note" role="status">
          <span>{t("common.slow")}</span>
          <button type="button" className="seg" onClick={onRetry}>
            {t("common.retry")}
          </button>
        </div>
      )}
    </>
  );
}
