import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), [tabindex]";

/**
 * Carte posée par-dessus l'écran (l'en-tête reste libre : la fenêtre se ferme
 * et se déplace). Le focus y entre, y reste, et revient d'où il venait.
 */
export default function Dialog({ title, onDismiss, children }: { title: string; onDismiss(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") return onDismiss();
    if (e.key.toLowerCase() !== "tab") return;
    const all = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement !== edge && document.activeElement !== box.current) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
  };

  return (
    <div className="fr-veil">
      <div className="fr-box" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={box} onKeyDown={onKeyDown}>
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  );
}
