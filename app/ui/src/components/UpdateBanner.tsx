import { useEffect, useRef, useState } from "react";
import type { AppState } from "../generated/AppState";
import { t } from "../i18n";
import { useBridge, type UpdateInfo } from "../bridge";
import { useAction } from "../ui/action";

type Step = "idle" | "installing" | "error";

/** Partie trouvée, sélection, chargement, partie : le bandeau attend la fin. */
const inGame = (s: AppState) => s.lcu === "champ_select" || s.phase === "readyCheck" || s.phase === "champSelect" || s.phase === "inProgress" || typeof s.phase === "object";

/** Lignes des notes de version, sans leur puce. */
const lines = (notes: string) => notes.split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);

/** Bandeau d'une version disponible : ce qui change, et redémarrer pour l'installer. */
export default function UpdateBanner() {
  const bridge = useBridge();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const stop = bridge.onUpdate(setUpdate);
    // La version a pu être trouvée avant que l'écran n'écoute.
    bridge.getUpdateStatus().then(
      (u) => alive && u && setUpdate(u),
      (err: unknown) => console.error("get_update_status", err),
    );
    return () => {
      alive = false;
      stop();
    };
  }, [bridge]);
  const told = useRef(false);
  useEffect(
    () =>
      bridge.onState((s) => {
        told.current = true;
        setBusy(inGame(s));
      }),
    [bridge],
  );
  // La partie a pu commencer avant que le bandeau n'écoute.
  const found = update !== null;
  useEffect(() => {
    if (!found || told.current) return;
    let alive = true;
    bridge
      .getState()
      .then((s) => alive && !told.current && setBusy(inGame(s)))
      .catch((err: unknown) => console.error("get_state", err));
    return () => {
      alive = false;
    };
  }, [bridge, found]);

  const install = useAction(() => {
    setStep("installing");
    return bridge.installUpdate().catch((err: unknown) => {
      console.error("install_update", err);
      setError(typeof err === "string" && err ? err : t("update.failed"));
      setStep("error");
    });
  });

  if (!update || busy) return null;

  const changes = update.notes ? lines(update.notes) : [];

  return (
    <div className="update-bar">
      <div className="update-row">
        <strong role="status">{t("update.available", { version: update.version })}</strong>
        {step === "error" && <span className="update-error">{error}</span>}
        <span className="spacer" />
        {changes.length > 0 && (
          <button type="button" className="update-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t("update.changes")}
          </button>
        )}
        <button type="button" className="update-btn" disabled={step === "installing"} aria-busy={step === "installing" || undefined} onClick={() => install.run()}>
          {t(step === "installing" ? "update.downloading" : "update.install")}
        </button>
      </div>
      {open && changes.length > 0 && (
        <ul className="update-notes ui-reveal">
          {changes.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
