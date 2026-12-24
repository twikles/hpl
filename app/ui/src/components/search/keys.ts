/** Touches de la recherche, comparées en minuscules. */
export const OPEN_KEY = "k";
export const PALETTE_KEY = { close: "escape", choose: "enter", trap: "tab", undo: "z" } as const;
export const MOVE_STEP: Readonly<Record<string, number>> = { arrowdown: 1, arrowup: -1 };
