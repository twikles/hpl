import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useBridge } from "../../bridge";
import { t } from "../../i18n";
import { DIALOG_KEYS } from "./keys";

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
export default function ReportDialog({ onClose }: { onClose(): void }) {
  const bridge = useBridge();
  const [text, setText] = useState("");
  const [step, setStep] = useState<Step>({ kind: "idle" });
  // Proposé, coché ; rien ne part sans « Envoyer ».
  const [crashed, setCrashed] = useState(false);
  const [attach, setAttach] = useState(true);
  const withCrash = crashed && attach;
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    field.current?.focus();
    return () => before?.focus();
  }, []);

  useEffect(() => {
    bridge.hasLastCrash().then(setCrashed, () => {});
  }, [bridge]);

  const send = () => {
    setStep({ kind: "sending" });
    bridge.sendReport(text.trim() || t("report.crashDescription"), withCrash).then(
      () => setStep({ kind: "sent" }),
      (err: unknown) => setStep({ kind: "failed", message: why(err) }),
    );
  };

  // Échap ferme ; Tab reste dans la fenêtre.
  const onKeyDown = (e: KeyboardEvent) => {
    if (DIALOG_KEYS[e.key] === "close") return onClose();
    if (DIALOG_KEYS[e.key] !== "move") return;
    const stops = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled), textarea, input") ?? []);
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
  };

  return createPortal(
    <div className="report-veil" onKeyDown={onKeyDown}>
      <div className="report" role="dialog" aria-modal="true" aria-labelledby="report-title" ref={box}>
        <header>
          <h2 id="report-title">{t("report.title")}</h2>
          <button type="button" className="st-btn" aria-label={t("report.close")} onClick={onClose}>
            ✕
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
            <button type="button" className="st-btn primary" disabled={(!text.trim() && !withCrash) || step.kind === "sending"} onClick={send}>
              {step.kind === "sending" ? t("report.sending") : t("report.send")}
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
