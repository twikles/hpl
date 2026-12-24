/** Touches des briques communes, en clés d'objet (aucun texte affiché). */
export const DIALOG_KEYS: Partial<Record<string, "close" | "move">> = { Escape: "close", Tab: "move" };

/** Onglets : l'onglet à atteindre depuis `i`. */
export const TAB_KEYS: Partial<Record<string, (i: number, count: number) => number>> = {
  ArrowRight: (i, count) => (i + 1) % count,
  ArrowDown: (i, count) => (i + 1) % count,
  ArrowLeft: (i, count) => (i - 1 + count) % count,
  ArrowUp: (i, count) => (i - 1 + count) % count,
  Home: () => 0,
  End: (_i, count) => count - 1,
};
