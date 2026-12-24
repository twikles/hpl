// Textes des finitions de la coque.
export const fr = {
  "ux.account.ask": "Retirer ce compte ?",
  "ux.account.remove": "Retirer",
  "ux.account.keep": "Garder",
  "ux.recent.cleared": "Recherches récentes effacées (Ctrl+Z dans la recherche)",
  "ux.undo": "Annuler",
  "ux.crash.page": "Cette page n'a pas pu s'afficher. Le reste de HPL fonctionne.",
  "ux.crash.app": "HPL n'a pas pu s'afficher. Recharge la fenêtre pour reprendre.",
  "ux.crash.retry": "Réessayer",
  "ux.crash.reload": "Recharger",
} as const;

export const en: Record<keyof typeof fr, string> = {
  "ux.account.ask": "Remove this account?",
  "ux.account.remove": "Remove",
  "ux.account.keep": "Keep",
  "ux.recent.cleared": "Recent searches cleared (Ctrl+Z in search)",
  "ux.undo": "Undo",
  "ux.crash.page": "This page could not be displayed. The rest of HPL still works.",
  "ux.crash.app": "HPL could not be displayed. Reload the window to continue.",
  "ux.crash.retry": "Try again",
  "ux.crash.reload": "Reload",
};
