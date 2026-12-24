// Textes des finitions de la coque.
export const fr = {
  "ux.account.ask": "Retirer ce compte ?",
  "ux.account.remove": "Retirer",
  "ux.account.keep": "Garder",
  "ux.recent.cleared": "Recherches récentes effacées (Ctrl+Z dans la recherche)",
  "ux.undo": "Annuler",
} as const;

export const en: Record<keyof typeof fr, string> = {
  "ux.account.ask": "Remove this account?",
  "ux.account.remove": "Remove",
  "ux.account.keep": "Keep",
  "ux.recent.cleared": "Recent searches cleared (Ctrl+Z in search)",
  "ux.undo": "Undo",
};
