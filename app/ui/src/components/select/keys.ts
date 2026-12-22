/** Touches de la liste déroulante, comparées en minuscules (hors des `.tsx` : aucun texte affiché). */
export const LIST_KEYS = {
  open: ["arrowdown", "arrowup", "enter", " "],
  choose: ["enter", " "],
  step: { arrowdown: 1, arrowup: -1, pagedown: 8, pageup: -8 } as Partial<Record<string, number>>,
  first: "home",
  last: "end",
  close: "escape",
  tab: "tab",
};
