import type { MouseEvent } from "react";

/** Clic sur une ligne : rien sur un autre contrôle (le bouton du nom a son propre clic)
 *  ni après une sélection de texte. */
export const rowClick = (open: () => void) => (e: MouseEvent) => {
  if ((e.target as Element).closest('button, a, input, select, label, [role="img"]')) return;
  if (window.getSelection()?.toString()) return;
  open();
};
