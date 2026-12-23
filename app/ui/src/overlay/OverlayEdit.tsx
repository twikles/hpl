import { useCallback, useEffect, type MouseEvent } from "react";
import type { Bridge } from "../bridge";
import { t } from "../i18n";
import "./overlay.css";

/**
 * Fenêtre de déplacement, hors partie : un cadre visible à glisser. La
 * position est enregistrée par l'application quand le mode se termine.
 */
export default function OverlayEdit({ bridge }: { bridge: Bridge }) {
  const finish = useCallback(() => {
    bridge.setOverlayEditing(false).catch((err: unknown) => console.error("set_overlay_editing", err));
  }, [bridge]);

  useEffect(() => {
    document.documentElement.classList.add("ov-root");
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && finish();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

  const drag = (e: MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    bridge.dragOverlay().catch((err: unknown) => console.error("drag_overlay", err));
  };

  return (
    <main className="ov-edit" onMouseDown={drag}>
      <h1>{t("overlay.moveMe")}</h1>
      <p>{t("overlay.editHint")}</p>
      <button type="button" className="st-btn primary" autoFocus onClick={finish}>
        {t("overlay.done")}
      </button>
    </main>
  );
}
