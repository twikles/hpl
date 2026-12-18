import { useEffect, useState } from "react";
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
      setError(typeof err === "string" && err ? err : "La mise à jour a échoué.");
      setPhase("error");
    });
  };

  return (
    <div className="update-pill" role="status">
      <span>Mise à jour {update.version} disponible</span>
      {phase === "error" && <span className="update-error">{error}</span>}
      <button type="button" className="update-btn" disabled={phase === "installing"} onClick={install}>
        {phase === "installing" ? "Téléchargement…" : "Installer et redémarrer"}
      </button>
    </div>
  );
}
