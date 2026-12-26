import type { Picks } from "./Champions";
import type { Pair } from "./Players";

const STORE = "hpl.compare";
export interface Kept {
  mode: "champions" | "players";
  picks: Picks;
  pair: Pair;
}

/** Les choix restent quand on change d'écran, jusqu'à la fermeture de la fenêtre. */
export function readKept(): Kept {
  const empty: Kept = { mode: "champions", picks: [null, null], pair: null };
  try {
    return { ...empty, ...(JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Partial<Kept>) };
  } catch {
    return empty;
  }
}

export function writeKept(kept: Kept) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(kept));
  } catch {
    // Stockage indisponible : les choix ne sont pas gardés.
  }
}
