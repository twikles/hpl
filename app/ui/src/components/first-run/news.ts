// « Quoi de neuf » : quelques lignes par version, embarquées dans l'application.
// Chaque version publiée ajoute son entrée en tête de `NOTES` (un test le vérifie).
import type { TKey } from "../../i18n";

export type NoteIcon = "opponent" | "builds" | "news" | "duel" | "rank" | "rename" | "picture" | "fix";

export interface Note {
  version: string;
  /** Trois au plus, quelques mots chacune. */
  lines: { icon: NoteIcon; text: TKey }[];
}

/** La plus récente en tête. */
export const NOTES: Note[] = [
  { version: "2.7.3", lines: [{ icon: "builds", text: "news.2730.digits" }] },
  { version: "2.7.2", lines: [{ icon: "duel", text: "news.2720.live" }] },
  { version: "2.7.1", lines: [{ icon: "fix", text: "news.2710.polish" }] },
  { version: "2.7.0", lines: [{ icon: "duel", text: "news.2700.board" }] },
  { version: "2.6.0", lines: [{ icon: "duel", text: "news.2600.scout" }] },
  { version: "2.5.0", lines: [{ icon: "rank", text: "news.2500.kit" }] },
  { version: "2.4.1", lines: [{ icon: "fix", text: "news.2410.more" }] },
  { version: "2.4.0", lines: [{ icon: "rank", text: "news.2400.ranks" }] },
  { version: "2.3.0", lines: [{ icon: "rank", text: "news.2300.split" }] },
  { version: "2.2.0", lines: [{ icon: "builds", text: "news.2200.pages" }] },
  { version: "2.1.0", lines: [{ icon: "opponent", text: "news.2100.tags" }] },
  { version: "2.0.4", lines: [{ icon: "fix", text: "news.2040.tip" }] },
  { version: "2.0.3", lines: [{ icon: "builds", text: "news.2030.clean" }] },
  { version: "2.0.2", lines: [{ icon: "builds", text: "news.2020.rows" }] },
  { version: "2.0.1", lines: [{ icon: "builds", text: "news.2010.items" }] },
  { version: "2.0.0", lines: [{ icon: "news", text: "news.2000.title" }] },
  { version: "1.18.1", lines: [{ icon: "rename", text: "news.1181.counter" }] },
  {
    version: "1.18.0",
    lines: [
      { icon: "rank", text: "news.1180.role" },
      { icon: "fix", text: "news.1180.lane" },
      { icon: "opponent", text: "news.1180.search" },
    ],
  },
  { version: "1.17.0", lines: [{ icon: "fix", text: "news.1170.security" }] },
  { version: "1.16.0", lines: [{ icon: "rank", text: "news.1160.score" }] },
  {
    version: "1.15.0",
    lines: [
      { icon: "builds", text: "news.1150.next" },
      { icon: "fix", text: "news.1150.rates" },
    ],
  },
  { version: "1.14.2", lines: [{ icon: "builds", text: "news.1142.late" }] },
  { version: "1.14.1", lines: [{ icon: "fix", text: "news.1141.tierlist" }] },
  { version: "1.14.0", lines: [{ icon: "picture", text: "news.1140.backdrop" }] },
  {
    version: "1.13.0",
    lines: [
      { icon: "picture", text: "news.1130.skin" },
      { icon: "rename", text: "news.1130.names" },
    ],
  },
  {
    version: "1.12.0",
    lines: [
      { icon: "duel", text: "news.1120.duel" },
      { icon: "rank", text: "news.1120.rank" },
    ],
  },
  { version: "1.11.0", lines: [{ icon: "news", text: "news.1110.news" }] },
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
