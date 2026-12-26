// « Quoi de neuf » : quelques lignes par version, embarquées dans l'application.
// Une version publiée avec du visible ajoute son entrée en tête de `NOTES`.
import type { TKey } from "../../i18n";

export type NoteIcon = "opponent" | "builds" | "other";

export interface Note {
  version: string;
  /** Trois au plus, quelques mots chacune. */
  lines: { icon: NoteIcon; text: TKey }[];
}

/** La plus récente en tête. */
export const NOTES: Note[] = [
  {
    version: "1.10.0",
    lines: [
      { icon: "opponent", text: "news.1100.opponent" },
      { icon: "builds", text: "news.1100.builds" },
    ],
  },
];

/** Au-delà, une longue absence donnerait un pavé. */
const SHOWN = 3;

const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/**
 * Les notes à montrer en passant de `seen` à `current`. Sans version lue (mise
 * à jour depuis une application qui ne la gardait pas), la plus récente seule.
 */
export function notesSince(seen: string | null, current: string, notes: Note[] = NOTES): Note[] {
  const fresh = notes.filter((n) => compare(n.version, current) <= 0 && (!seen || compare(n.version, seen) > 0));
  return fresh.slice(0, seen ? SHOWN : 1);
}
