import { useEffect, useRef, type RefObject } from "react";
import { isAbove, isTop, pushLayer, type Layer } from "./layers";

/** Ferme un menu ou un panneau au clic dehors et à Échap. Échap rend le focus à
 *  `refs[0]` (le bouton qui l'a ouvert) ; le clic dehors le laisse où l'on a cliqué. */
export function useDismiss(open: boolean, refs: readonly RefObject<HTMLElement | null>[], onClose: () => void): void {
  const latest = useRef({ refs, onClose });
  latest.current = { refs, onClose };
  useEffect(() => {
    if (!open) return;
    const contains = (node: Node) => latest.current.refs.some((ref) => ref.current?.contains(node));
    const layer: Layer = { contains, anchor: () => latest.current.refs.find((ref) => ref.current)?.current };
    const remove = pushLayer(layer);
    const outside = (e: Event) => {
      // Un clic dans ce qui est posé au-dessus (la fenêtre qu'il a ouverte) n'est pas dehors.
      const target = e.target as Node;
      if (!contains(target) && !isAbove(layer, target)) latest.current.onClose();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !isTop(layer)) return;
      e.preventDefault();
      latest.current.refs[0]?.current?.focus();
      latest.current.onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      remove();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
}
