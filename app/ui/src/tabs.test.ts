import { describe, expect, it } from "vitest";
import { fr } from "./i18n/fr";
import { TABS, tabLabel, usesPlayer } from "./tabs";

describe("registre d'onglets", () => {
  it("garde l'ordre et les identifiants de la barre", () => {
    expect(TABS.map((t) => t.id)).toEqual(["home", "selection", "profile", "history", "collection", "tierlist", "ladder", "matchups", "compare", "studio", "live", "recap", "champion", "settings"]);
  });

  it("a des identifiants uniques et un libellé traduit", () => {
    expect(new Set(TABS.map((t) => t.id)).size).toBe(TABS.length);
    for (const tab of TABS) {
      expect(tab.labelKey in fr).toBe(true);
      expect(tabLabel(tab.labelKey)).not.toBe("");
    }
    expect(TABS.map((t) => tabLabel(t.labelKey))).toEqual(["Tableau de bord", "Sélection", "Joueur", "Historique", "Collection", "Tier list & Builds", "Classements", "Comparateur", "Comparateur", "Data Studio", "En cours", "Récap", "Champion", "Réglages"]);
  });

  it("seuls Accueil, Joueur, Historique et Partie en cours lisent le joueur", () => {
    expect(TABS.filter((t) => usesPlayer(t.id)).map((t) => t.id)).toEqual(["home", "profile", "history", "live"]);
  });
});
