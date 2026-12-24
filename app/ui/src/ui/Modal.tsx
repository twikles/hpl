import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DIALOG_KEYS } from "./keys";
import { leaving } from "./presence";

type Props = {
  label: string;
  /** Id d'un titre visible, à la place de `label`. */
  labelledBy?: string;
  /** Pendant la sortie (usePresence) : plus de clic ni de clavier, focus déjà rendu. */
  closing?: boolean;
  onClose(): void;
  initialFocus?: RefObject<HTMLElement>;
  className?: string;
  veilClassName?: string;
  onKeyDown?(e: KeyboardEvent): void;
  children: ReactNode;
};

const STOPS = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Fenêtres ouvertes, la dernière au-dessus. */
const stack: object[] = [];

/** Fenêtre modale : voile, focus gardé dedans puis rendu, Échap et clic sur le voile. */
export default function Modal({ label, labelledBy, closing = false, onClose, initialFocus, className, veilClassName, onKeyDown, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Le clic ne ferme que s'il a commencé sur le voile (pas un texte sélectionné puis lâché dehors).
  const onVeil = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (closing) return;
    const node = box.current!;
    const before = document.activeElement as HTMLElement | null;
    (initialFocus?.current ?? node.querySelector<HTMLElement>(STOPS) ?? node).focus();
    // Échap quand le focus est retombé sur la page (élément focalisé disparu).
    const id = {};
    stack.push(id);
    const escape = (e: globalThis.KeyboardEvent) => {
      if (DIALOG_KEYS[e.key] === "close" && e.target === document.body && stack[stack.length - 1] === id) close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      stack.splice(stack.indexOf(id), 1);
      const active = document.activeElement;
      if (!node.isConnected || node.contains(active) || active === document.body) before?.focus();
    };
    // `initialFocus` ne compte qu'à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  const keys = (e: KeyboardEvent) => {
    onKeyDown?.(e);
    // Une fenêtre au-dessus d'une autre (portail) ne laisse rien remonter.
    const role = DIALOG_KEYS[e.key];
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
        if (onVeil.current && e.target === e.currentTarget) close.current();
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
