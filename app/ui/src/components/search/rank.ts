// Résultats de la recherche globale : calculés sur place, aucune requête.
import type { Catalog } from "../../generated/Catalog";
import type { LadderEntry } from "../../generated/LadderEntry";
import type { RiotId } from "../../generated/RiotId";
import { parseRiotId } from "../../profile-format";
import { sameId } from "./recent";

export type PlayerSource = "typed" | "friend" | "recent" | "ladder";

export type SearchResult =
  | { kind: "player"; source: PlayerSource; id: RiotId; entry?: LadderEntry }
  | { kind: "champion"; championId: number; name: string };

export const CHAMPION_LIMIT = 8;
export const LADDER_LIMIT = 6;

export const CATEGORIES = ["all", "players", "champions", "ranked"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Section d'un résultat : mes joueurs, les champions, les joueurs du classement. */
export const categoryOf = (r: SearchResult): Exclude<Category, "all"> =>
  r.kind === "champion" ? "champions" : r.source === "ladder" ? "ranked" : "players";

/** Minuscules sans accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Sans espaces ni ponctuation : `Kai'Sa` se trouve avec `kaisa`. */
const squash = (s: string) => fold(s).replace(/[^\p{L}\p{N}#]/gu, "");

/** 0 exact, 1 début du nom, 2 début d'un mot, 3 ailleurs ; `null` : pas trouvé. */
function championScore(name: string, needle: string): number | null {
  const full = squash(name);
  if (full === needle) return 0;
  if (full.startsWith(needle)) return 1;
  const words = fold(name).split(/\s+/);
  if (words.some((_, i) => i > 0 && squash(words.slice(i).join(" ")).startsWith(needle))) return 2;
  return full.includes(needle) ? 3 : null;
}

interface Query {
  query: string;
  catalog: Catalog | null;
  recent: readonly RiotId[];
  friends?: readonly RiotId[];
  /** Classement solo/duo déjà connu du serveur, s'il a été lu. */
  ladder?: readonly LadderEntry[];
}

/** Joueurs (Riot ID saisi, amis, recherches récentes), champions, puis joueurs classés. */
export function searchResults({ query, catalog, recent, friends = [], ladder = [] }: Query): SearchResult[] {
  const needle = squash(query);
  const players: Extract<SearchResult, { kind: "player" }>[] = [];
  const known: [PlayerSource, readonly RiotId[]][] = [
    ["friend", friends],
    ["recent", recent],
  ];
  for (const [source, ids] of known) {
    for (const id of ids) {
      if (!squash(`${id.gameName}#${id.tagLine}`).includes(needle)) continue;
      if (!players.some((p) => sameId(p.id, id))) players.push({ kind: "player", source, id });
    }
  }

  const typed = parseRiotId(query);
  if (typed) {
    const at = players.findIndex((p) => sameId(p.id, typed));
    // Déjà connu : on le remonte, sans proposer deux fois le même joueur.
    if (at >= 0) players.unshift(...players.splice(at, 1));
    else players.unshift({ kind: "player", source: "typed", id: typed });
  }

  if (!needle) return players;
  const champions = Object.entries(catalog?.championNames ?? {})
    .flatMap(([id, name]) => {
      const score = championScore(name, needle);
      return score === null ? [] : [{ score, championId: Number(id), name }];
    })
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, "fr"))
    .slice(0, CHAMPION_LIMIT)
    .map(({ championId, name }): SearchResult => ({ kind: "champion", championId, name }));
  const ranked: SearchResult[] = [];
  for (const entry of ladder) {
    if (ranked.length === LADDER_LIMIT) break;
    if (!entry.gameName || !entry.tagLine) continue;
    const id = { gameName: entry.gameName, tagLine: entry.tagLine };
    if (!squash(`${id.gameName}#${id.tagLine}`).includes(needle) || players.some((p) => sameId(p.id, id))) continue;
    ranked.push({ kind: "player", source: "ladder", id, entry });
  }
  return [...players, ...champions, ...ranked];
}
