// Langue au démarrage d'une fenêtre, et retour à l'écran où elle a été changée.
import type { Bridge } from "./bridge";
import { applyLanguage } from "./i18n";

const TAB = "hpl.tab";

/** Aligne la fenêtre sur le réglage enregistré (recharge s'ils diffèrent). */
export async function followLanguage(bridge: Pick<Bridge, "getSettings">): Promise<void> {
  try {
    applyLanguage((await bridge.getSettings()).language);
  } catch (err) {
    console.error("get_settings", err);
  }
}

/** Avant le rechargement : revenir sur les réglages. */
export function rememberSettingsTab() {
  try {
    sessionStorage.setItem(TAB, "settings");
  } catch {
    // Sans stockage, l'écran d'accueil s'ouvre : rien de grave.
  }
}

/** L'onglet à rouvrir, une seule fois. */
export function takeReturnTab(): "settings" | undefined {
  try {
    const tab = sessionStorage.getItem(TAB);
    sessionStorage.removeItem(TAB);
    return tab === "settings" ? "settings" : undefined;
  } catch {
    return undefined;
  }
}
