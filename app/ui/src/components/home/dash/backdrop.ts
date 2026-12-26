// L'image d'accueil choisie sur ce PC ; sans choix, l'accueil montre le champion principal.
import type { Catalog } from "../../../generated/Catalog";
import { centeredOf, portraitOf } from "./dash-data";

export interface Backdrop {
  champion: number;
  /** Numéro du skin chez Data Dragon ; 0 : l'apparence de base. */
  skin: number;
}

const STORE = "hpl.backdrop";
const whole = (n: unknown, min: number): n is number => Number.isInteger(n) && (n as number) >= min;

export function readBackdrop(): Backdrop | null {
  try {
    const kept = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Backdrop> | null;
    return kept && whole(kept.champion, 1) && whole(kept.skin, 0) ? { champion: kept.champion, skin: kept.skin } : null;
  } catch {
    return null;
  }
}

export function saveBackdrop(next: Backdrop | null) {
  try {
    if (next) localStorage.setItem(STORE, JSON.stringify(next));
    else localStorage.removeItem(STORE);
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}

/** Large pour la scène, vertical pour les vignettes. */
export const artOf = (catalog: Catalog | null, { champion, skin }: Backdrop, kind: "centered" | "loading") => (kind === "centered" ? centeredOf : portraitOf)(catalog, champion, "", skin);
