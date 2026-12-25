import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DIALOG_KEYS } from "./keys";
import { isTop, isTopModal, pushLayer, type Layer } from "./layers";
import { leaving } from "./presence";

type Props = {
  label: string;
  /** Id d'un titre visible, à la place de `label`. */
  labelledBy?: string;
  /** Pendant la sortie (usePresence) : plus de clic ni de clavier, focus déjà rendu. */
  closing?: boolean;
  onClose(): void;
  /** `false` : un clic sur le voile ne ferme pas (saisie ou guide à ne pas perdre). */
  dismissOnVeil?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  veilClassName?: string;
  onKeyDown?(e: KeyboardEvent): void;
  children: ReactNode;
};

const STOPS = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Fenêtre modale : voile, focus gardé dedans puis rendu, Échap et clic sur le voile. */
export default function Modal({ label, labelledBy, closing = false, onClose, dismissOnVeil = true, initialFocus, className, veilClassName, onKeyDown, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<Layer>({
    modal: true,
    // Le voile compte : il couvre la page.
    contains: (node) => box.current?.parentElement?.contains(node) ?? false,
    anchor: () => box.current,
  }).current;
  // Le clic ne ferme que s'il a commencé sur le voile (pas un texte sélectionné puis lâché dehors).
  const onVeil = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (closing) return;
    const node = box.current!;
    const before = document.activeElement as HTMLElement | null;
    (initialFocus?.current ?? node.querySelector<HTMLElement>(STOPS) ?? node).focus();
    const remove = pushLayer(layer);
    // Échap et Tab quand le focus est retombé sur la page (élément focalisé disparu).
    const lost = (e: globalThis.KeyboardEvent) => {
      if (e.target !== document.body || e.defaultPrevented) return;
      const role = DIALOG_KEYS[e.key];
      if (role === "close" && isTop(layer)) close.current();
      if (role === "move" && isTopModal(layer)) {
        e.preventDefault();
        const stops = node.querySelectorAll<HTMLElement>(STOPS);
        (stops[e.shiftKey ? stops.length - 1 : 0] ?? node).focus();
      }
    };
    window.addEventListener("keydown", lost);
    return () => {
      window.removeEventListener("keydown", lost);
      remove();
      const active = document.activeElement;
      if (!node.isConnected || node.contains(active) || active === document.body) before?.focus();
    };
    // `initialFocus` ne compte qu'à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  const keys = (e: KeyboardEvent) => {
    onKeyDown?.(e);
    const role = DIALOG_KEYS[e.key];
    // Un menu est ouvert devant : Échap continue jusqu'à lui (useDismiss).
    if (role === "close" && !isTop(layer)) return;
    // Une fenêtre au-dessus d'une autre (portail) ne laisse rien remonter.
    if (role) e.stopPropagation();
    if (e.defaultPrevented) return;
    if (role === "close") return close.current();
    if (role !== "move") return;
    const stops = Array.from(box.current!.querySelectorAll<HTMLElement>(STOPS));
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (stops.length && document.activeElement !== edge && document.activeElement !== box.current) return;
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
  };

  return createPortal(
    <div
      className={["ui-veil", veilClassName, closing && "ui-closing"].filter(Boolean).join(" ")}
      {...leaving(closing)}
      onKeyDown={keys}
      onPointerDown={(e) => (onVeil.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (dismissOnVeil && onVeil.current && e.target === e.currentTarget) close.current();
        onVeil.current = false;
      }}
    >
      <div className={className} role="dialog" aria-modal="true" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} tabIndex={-1} ref={box}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
