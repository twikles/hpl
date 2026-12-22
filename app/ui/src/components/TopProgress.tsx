import { useEffect, useState } from "react";
import type { Activity } from "../bridge/activity";
import { t } from "../i18n";

/** Temps d'affichage minimal : une réponse immédiate ne fait pas clignoter. */
const SETTLE_MS = 250;

/** Fine barre en haut de la fenêtre, le temps que l'écran qu'on vient d'ouvrir reçoive ses données. */
export default function TopProgress({ activity, screenKey }: { activity: Activity; screenKey: string }) {
  const [loading, setLoading] = useState(true);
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
  return loading ? <div className="top-progress" role="progressbar" aria-label={t("common.loading")} /> : null;
}
