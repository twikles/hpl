import { useRef, useState } from "react";
import type { LcuState } from "../../generated/LcuState";
import { t } from "../../i18n";
import { useDismiss } from "../../ui/dismiss";
import { leaving, usePresence } from "../../ui/presence";
import Icon from "../Icon";
import ReportDialog from "./ReportDialog";
import { problemOf, useServer } from "./useServer";

interface Props {
  lcu: LcuState | undefined;
  onSettings(): void;
}

/** Signal du bandeau : absent quand tout va bien, en toutes lettres quand le serveur pose problème. */
export default function StatusButton({ lcu, onSettings }: Props) {
  const { server, check } = useServer();
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = usePresence(open);
  const report = usePresence(reporting);
  useDismiss(open, [toggle, box], () => setOpen(false));

  const problem = problemOf(server);
  const league = lcu === undefined ? null : lcu !== "disconnected";
  // Tout va bien : rien. Un panneau ou un rapport déjà ouvert reste jusqu'à sa fermeture.
  if (!problem && !panel.shown && !report.shown) return null;

  return (
    <div className="hstat">
      <button
        ref={toggle}
        type="button"
        className="hstat-btn"
        aria-expanded={open}
        onClick={() => {
          if (!open) check();
          setOpen(!open);
        }}
      >
        {problem && <Icon name="alert" size={15} />}
        <span role="status">{t(problem ? problem.short : "status.restored")}</span>
      </button>
      {panel.shown && (
        <div ref={box} className={panel.closing ? "hstat-panel ui-closing" : "hstat-panel"} role="dialog" aria-label={t("status.title")} {...leaving(panel.closing)}>
          <h2>{t("status.server")}</h2>
          <p>{problem ? t(problem.long) : t("status.serverOk")}</p>
          {problem && (
            <div className="hstat-actions">
              <button type="button" className="st-btn" onClick={check}>
                {t("common.retry")}
              </button>
              <button
                type="button"
                className="st-btn"
                onClick={() => {
                  setOpen(false);
                  onSettings();
                }}
              >
                {t("common.openSettings")}
              </button>
            </div>
          )}
          <h2>{t("status.league")}</h2>
          <p>{league === null ? t("status.checking") : league ? t("status.leagueOk") : t("status.leagueNone")}</p>
          <button
            type="button"
            className="st-btn hstat-report"
            onClick={() => {
              // Le rapport rendra le focus ici : ce bouton-ci disparaît avec le panneau.
              toggle.current?.focus();
              setOpen(false);
              setReporting(true);
            }}
          >
            {t("report.title")}
          </button>
        </div>
      )}
      {report.shown && <ReportDialog closing={report.closing} onClose={() => setReporting(false)} />}
    </div>
  );
}
