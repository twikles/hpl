import { useEffect, useRef, useState } from "react";
import type { AppState } from "../generated/AppState";
import { t } from "../i18n";
import { useBridge, type UpdateInfo } from "../bridge";
import { useAction } from "../ui/action";
import { useDismiss } from "../ui/dismiss";
import { leaving, usePresence } from "../ui/presence";
import Icon from "./Icon";

type Step = "idle" | "installing" | "error";

/** Partie trouvée, sélection, chargement, partie : la pastille attend la fin. */
const inGame = (s: AppState) => s.lcu === "champ_select" || s.phase === "readyCheck" || s.phase === "champSelect" || s.phase === "inProgress" || typeof s.phase === "object";

/** Lignes des notes de version, sans leur puce ni la ligne qui ne redit que le numéro. */
const lines = (notes: string) =>
  notes
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*]|#+)\s+/, "").trim())
    .filter((l) => l && !/^(?:hpl\s+)?(?:version\s+)?v?\d+(?:\.\d+)+$/i.test(l));

/** Pastille d'une version disponible : ce qui change, et redémarrer pour l'installer. */
export default function UpdateBanner() {
  const bridge = useBridge();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = usePresence(open);
  useDismiss(open, [toggle, box], () => setOpen(false));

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
  // La partie a pu commencer avant que la pastille n'écoute.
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
    <div className="hstat">
      <button ref={toggle} type="button" className="hpill" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="download" size={15} />
        <span aria-hidden="true">{update.version}</span>
        <span className="sr-only" role="status">
          {t("update.available", { version: update.version })}
        </span>
      </button>
      {panel.shown && (
        <div ref={box} className={panel.closing ? "hstat-panel update-panel ui-closing" : "hstat-panel update-panel"} role="dialog" aria-label={t("update.available", { version: update.version })} {...leaving(panel.closing)}>
          {changes.length > 0 && (
            <ul>
              {changes.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
          {step === "error" && <p role="alert">{error}</p>}
          <button type="button" className="update-btn" disabled={step === "installing"} aria-busy={step === "installing" || undefined} onClick={() => install.run()}>
            {t(step === "installing" ? "update.downloading" : "update.install")}
          </button>
        </div>
      )}
    </div>
  );
}
