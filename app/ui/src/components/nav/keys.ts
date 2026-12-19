/** Pas de déplacement au clavier dans le menu, par touche. */
export const NAV_KEY_STEP: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** Pictogrammes de la bascule replier / déplier. */
export const CHEVRON = { collapse: "\u00ab", expand: "\u00bb" } as const;

/** Touche qui ferme la liste des comptes (comparée en minuscules). */
export const CLOSE_KEY = "escape";
