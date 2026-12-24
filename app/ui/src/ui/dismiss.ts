import { useEffect, useRef, type RefObject } from "react";

/** Panneaux ouverts, le dernier au-dessus : Échap ne ferme que lui. */
const stack: object[] = [];

/** Ferme un menu ou un panneau au clic dehors et à Échap. Échap rend le focus à
 *  `refs[0]` (le bouton qui l'a ouvert) ; le clic dehors le laisse où l'on a cliqué. */
export function useDismiss(open: boolean, refs: readonly RefObject<HTMLElement>[], onClose: () => void): void {
  const latest = useRef({ refs, onClose });
  latest.current = { refs, onClose };
  useEffect(() => {
    if (!open) return;
    const id = {};
    stack.push(id);
    const outside = (e: Event) => {
      if (!latest.current.refs.some((ref) => ref.current?.contains(e.target as Node))) latest.current.onClose();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || stack[stack.length - 1] !== id) return;
      e.preventDefault();
      latest.current.refs[0]?.current?.focus();
      latest.current.onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      stack.splice(stack.indexOf(id), 1);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
}
