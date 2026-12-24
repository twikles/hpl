// Textes des finitions du joueur.
export const fr = {
  "history.filter.clear": "Effacer les filtres",
  "friends.removedToast": "{name} retiré de tes amis",
  "friends.undo": "Annuler",
  "friends.undoFailed": "{name} n'a pas pu être remis dans tes amis. Réessaie depuis son profil.",
} as const;
export const en: Record<keyof typeof fr, string> = {
  "history.filter.clear": "Clear filters",
  "friends.removedToast": "{name} removed from your friends",
  "friends.undo": "Undo",
  "friends.undoFailed": "{name} could not be put back in your friends. Try again from their profile.",
};
