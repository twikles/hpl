import { useEffect, useState } from "react";
import { t } from "../i18n";
import { useBridge, type UpdateInfo } from "../bridge";

type Phase = "idle" | "installing" | "error";

/** Pastille discrète du bandeau : n'apparaît que si une mise à jour est disponible. */
export default function UpdateBanner() {
  const bridge = useBridge();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");

  useEffect(() => bridge.onUpdate(setUpdate), [bridge]);

  if (!update) return null;

  const install = () => {
    setPhase("installing");
    bridge.installUpdate().catch((err: unknown) => {
      console.error("install_update", err);
      setError(typeof err === "string" && err ? err : t("update.failed"));
      setPhase("error");
    });
  };

  return (
    <div className="update-pill" role="status">
      <span>{t("update.available", { version: update.version })}</span>
      {phase === "error" && <span className="update-error">{error}</span>}
      <button type="button" className="update-btn" disabled={phase === "installing"} onClick={install}>
        {phase === "installing" ? t("update.downloading") : t("update.install")}
      </button>
    </div>
  );
}
