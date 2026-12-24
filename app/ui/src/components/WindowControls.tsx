import { tip } from "../ui/Tips";
import { useBridge } from "../bridge";
import { t } from "../i18n";

/** Réduire, agrandir et fermer : la fenêtre n'a pas de barre de titre Windows. */
export default function WindowControls() {
  const bridge = useBridge();
  const buttons = [
    { id: "min", label: t("window.minimize"), path: "M1 5.5h9", run: () => bridge.minimizeWindow() },
    { id: "max", label: t("window.maximize"), path: "M1.5 1.5h8v8h-8z", run: () => bridge.toggleMaximizeWindow() },
    { id: "close", label: t("window.close"), path: "M1.5 1.5l8 8M9.5 1.5l-8 8", run: () => bridge.closeWindow() },
  ];
  return (
    <div className="winctl">
      {buttons.map((b) => (
        <button key={b.id} type="button" className={`winbtn ${b.id}`} aria-label={b.label} {...tip(b.label)} onClick={() => void b.run().catch((err: unknown) => console.error(b.id, err))}>
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" aria-hidden="true">
            <path d={b.path} />
          </svg>
        </button>
      ))}
    </div>
  );
}
