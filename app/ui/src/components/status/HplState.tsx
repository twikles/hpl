import type { LcuState } from "../../generated/LcuState";
import { t } from "../../i18n";
import { problemOf, useServer } from "./useServer";

/** Serveur et client League, en deux phrases : dans Réglages > Aide. */
export default function HplState({ lcu }: { lcu: LcuState | undefined }) {
  const { server } = useServer();
  const problem = problemOf(server);
  return (
    <ul className="st-state" aria-label={t("status.title")}>
      <li className={problem ? "down" : undefined}>{problem ? t(problem.long) : server === "checking" ? t("status.checking") : t("status.serverOk")}</li>
      <li>{lcu === undefined ? t("status.checking") : lcu === "disconnected" ? t("status.leagueNone") : t("status.leagueOk")}</li>
    </ul>
  );
}
