/** Touches de la recherche, comparées en minuscules. */
export const OPEN_KEY = "k";
export const PALETTE_KEY = { close: "escape", choose: "enter", trap: "tab" } as const;
export const MOVE_STEP: Readonly<Record<string, number>> = { arrowdown: 1, arrowup: -1 };

/** Pictogrammes de la barre du haut. */
export const BAR_ICON = { back: "\u2190", forward: "\u2192", reload: "\u21bb", search: "\u2315" } as const;
