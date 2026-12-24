import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { LcuState } from "../../generated/LcuState";
import { t, type TKey } from "../../i18n";
import { watchWindow } from "../../window-visible";
import { useDismiss } from "../../ui/dismiss";
import { leaving, usePresence } from "../../ui/presence";
import { tip } from "../../ui/Tips";
import ReportDialog from "./ReportDialog";

/** Une lecture légère (cache du serveur), seulement fenêtre affichée. */
const CHECK_EVERY_MS = 60_000;

type Problem = "unreachable" | "timeout" | "unauthorized" | "error";
type Server = "checking" | "ok" | Problem;

const PROBLEMS: Record<Problem, { short: TKey; long: TKey }> = {
  unreachable: { short: "status.unreachable", long: "status.unreachableHelp" },
  timeout: { short: "status.timeout", long: "status.timeoutHelp" },
  unauthorized: { short: "status.unauthorized", long: "status.unauthorizedHelp" },
  error: { short: "status.error", long: "status.errorHelp" },
};

const kindOf = (err: unknown): Server => {
  // Un serveur occupé répond : rien à signaler.
  if (err === "rate_limited") return "ok";
  return err === "unreachable" || err === "timeout" || err === "unauthorized" ? err : "error";
};

interface Props {
  lcu: LcuState | undefined;
  onSettings(): void;
}

/** Point d'état du bandeau : muet quand tout va, explicite quand ça cloche. */
export default function StatusButton({ lcu, onSettings }: Props) {
  const bridge = useBridge();
  const [server, setServer] = useState<Server>("checking");
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = usePresence(open);
  const report = usePresence(reporting);
  // Une réponse plus ancienne que la dernière demande est ignorée.
  const asked = useRef(0);

  const check = useCallback(() => {
    const mine = ++asked.current;
    const settle = (next: Server) => mine === asked.current && setServer(next);
    bridge.checkServer().then(
      () => settle("ok"),
      (err: unknown) => settle(kindOf(err)),
    );
  }, [bridge]);

  useEffect(() => {
    const win = watchWindow(bridge);
    check();
    const timer = setInterval(() => win.shown() && check(), CHECK_EVERY_MS);
    return () => {
      clearInterval(timer);
      win.stop();
    };
  }, [bridge, check]);

  useDismiss(open, [toggle, box], () => setOpen(false));

  const problem = server === "ok" || server === "checking" ? null : PROBLEMS[server];
  const league = lcu === undefined ? null : lcu !== "disconnected";
  const summary = problem ? t(problem.short) : server === "checking" ? t("status.checking") : t("status.ok");

  return (
    <div className="hstat">
      <button
        ref={toggle}
        type="button"
        className={problem ? "hstat-btn bad" : "hstat-btn"}
        aria-label={t("status.button", { summary })}
        {...tip(t("status.button", { summary }))}
        aria-expanded={open}
        onClick={() => {
          if (!open) check();
          setOpen(!open);
        }}
      >
        <span className={server === "ok" ? "hstat-dot ok" : "hstat-dot"} aria-hidden="true" />
        {problem && <span role="status">{t(problem.short)}</span>}
      </button>
      {panel.shown && (
        <div ref={box} className={panel.closing ? "hstat-panel ui-closing" : "hstat-panel"} role="dialog" aria-label={t("status.title")} {...leaving(panel.closing)}>
          <h2>{t("status.server")}</h2>
          <p>{problem ? t(problem.long) : server === "checking" ? t("status.checking") : t("status.serverOk")}</p>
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
