import { useRef, type KeyboardEvent } from "react";
import { TAB_KEYS } from "./keys";

/** Onglets au clavier : un seul dans l'ordre de tabulation, flèches en boucle, Origine
 *  et Fin ; l'onglet atteint est choisi. À étaler sur chaque bouton : `{...tab(i)}`. */
export function useTabKeys(count: number, active: number, onPick: (i: number) => void) {
  const nodes = useRef<(HTMLButtonElement | null)[]>([]);
  return (i: number) => ({
    ref(el: HTMLButtonElement | null) {
      nodes.current[i] = el;
    },
    tabIndex: (i === (active >= 0 && active < count ? active : 0) ? 0 : -1) as 0 | -1,
    onKeyDown(e: KeyboardEvent) {
      const to = TAB_KEYS[e.key]?.(i, count);
      if (to === undefined) return;
      e.preventDefault();
      nodes.current[to]?.focus();
      onPick(to);
    },
  });
}
