import { useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import { t } from "../../i18n";
import Modal from "../../ui/Modal";
import { useAction } from "../../ui/action";
import Icon from "../Icon";

/** Le serveur garde 2 000 octets ; les accents en prennent deux. */
const MAX_CHARS = 1_000;

type Step = { kind: "idle" | "sending" | "sent" } | { kind: "failed"; message: string };

const why = (err: unknown) =>
  err === "unreachable" || err === "timeout"
    ? t("report.failedUnreachable")
    : err === "unauthorized"
      ? t("report.failedKey")
      : err === "not_found"
        ? t("report.failedOld")
        : err === "rate_limited"
          ? t("report.failedLimit")
          : t("report.failed");

/** « Signaler un problème » : quelques mots, le reste est joint par l'application. */
export default function ReportDialog({ closing, onClose }: { closing?: boolean; onClose(): void }) {
  const bridge = useBridge();
  const [text, setText] = useState("");
  const [step, setStep] = useState<Step>({ kind: "idle" });
  // Proposé, coché ; rien ne part sans « Envoyer ».
  const [crashed, setCrashed] = useState(false);
  const [attach, setAttach] = useState(true);
  const withCrash = crashed && attach;
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bridge.hasLastCrash().then(setCrashed, () => {});
  }, [bridge]);

  const sending = useAction(() => {
    setStep({ kind: "sending" });
    return bridge.sendReport(text.trim() || t("report.crashDescription"), withCrash).then(
      () => setStep({ kind: "sent" }),
      (err: unknown) => setStep({ kind: "failed", message: why(err) }),
    );
  });

  return (
    <Modal label={t("report.title")} labelledBy="report-title" closing={closing} onClose={onClose} dismissOnVeil={false} initialFocus={field} className="report" veilClassName="report-veil">
        <header>
          <h2 id="report-title">{t("report.title")}</h2>
          <button type="button" className="st-btn" aria-label={t("report.close")} onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </header>
        {step.kind === "sent" ? (
          <p role="status">{t("report.sent")}</p>
        ) : (
          <>
            <label htmlFor="report-text">{t("report.what")}</label>
            <textarea id="report-text" className="st-input" ref={field} rows={5} maxLength={MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)} />
            {crashed && (
              <label className="report-crash">
                <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
                {t("report.crash")}
              </label>
            )}
            <p className="report-note">{t("report.note")}</p>
            {step.kind === "failed" && <p role="alert">{step.message}</p>}
            <button type="button" className="st-btn primary" disabled={(!text.trim() && !withCrash) || step.kind === "sending"} aria-busy={sending.busy || undefined} onClick={() => sending.run()}>
              {step.kind === "sending" ? t("report.sending") : t("report.send")}
            </button>
          </>
        )}
    </Modal>
  );
}
