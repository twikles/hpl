// Ce que la chronologie d'une partie permet de montrer, et ses états d'attente.
import type { ReactNode } from "react";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t } from "../../i18n";
import { profileErrorText } from "../../profile-format";
import Skel from "../Skeleton";
import type { OnDemand } from "./useOnDemand";

/** Chargement, indisponible ou erreur ; sinon `children` avec la chronologie. */
export default function TimelineGate({
  timeline,
  players,
  children,
}: {
  timeline: OnDemand<MatchTimeline>;
  /** Nombre de joueurs de la partie : une chronologie qui n'en couvre pas autant est écartée. */
  players: number;
  children(data: MatchTimeline): ReactNode;
}) {
  const { data, error, loading, retry } = timeline;
  if (data && data.kills.length === players && data.items.length === players) return <>{children(data)}</>;
  if (loading)
    return (
      <div role="status" className="gd-wait">
        <span className="sr-only">{t("game.timeline.loading")}</span>
        <Skel w="100%" h={28} r={8} />
        <Skel w="100%" h={28} r={8} />
        <Skel w="70%" h={28} r={8} />
      </div>
    );
  if (data || error === "not_found")
    return (
      <p role="status" className="muted">
        {t("game.timeline.none")}
      </p>
    );
  return (
    <div role="status" className="gd-wait">
      <p className="muted">{profileErrorText(error)}</p>
      <button type="button" className="chip" onClick={retry}>
        {t("common.retry")}
      </button>
    </div>
  );
}
