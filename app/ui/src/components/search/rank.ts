// Résultats de la recherche globale : calculés sur place, aucune requête.
import type { Catalog } from "../../generated/Catalog";
import type { LadderEntry } from "../../generated/LadderEntry";
import type { RiotId } from "../../generated/RiotId";
import { parseRiotId } from "../../profile-format";
import { sameId } from "./recent";
import { LANG } from "../../i18n";

export type PlayerSource = "typed" | "friend" | "recent" | "ladder";

export interface Named {
  championId: number;
  name: string;
}

export type SearchResult =
  | { kind: "player"; source: PlayerSource; id: RiotId; entry?: LadderEntry }
  | { kind: "champion"; championId: number; name: string }
  /** Deux champions saisis ensemble : « yone vs ahri ». */
  | { kind: "duel"; mine: Named; theirs: Named };

export const CHAMPION_LIMIT = 8;
export const LADDER_LIMIT = 6;

export const CATEGORIES = ["all", "players", "champions", "ranked"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Section d'un résultat : mes joueurs, les champions, les joueurs du classement. */
export const categoryOf = (r: SearchResult): Exclude<Category, "all"> =>
  r.kind !== "player" ? "champions" : r.source === "ladder" ? "ranked" : "players";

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

/** Mots qui séparent les deux champions d'un duel. */
const VERSUS = /^(vs\.?|versus|contre)$/i;

/** Le champion qu'un bout de saisie désigne sans ambiguïté : nom exact, ou début d'au moins trois lettres. */
function sided(words: string[], champions: readonly Named[]): (Named & { score: number }) | null {
  const needle = squash(words.join(" "));
  if (!needle) return null;
  const found = champions
    .flatMap((c) => {
      const score = championScore(c.name, needle);
      return score === 0 || (score === 1 && needle.length >= 3) ? [{ ...c, score }] : [];
    })
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, LANG));
  return found[0] ?? null;
}

/** « yone ahri » ou « yone vs ahri » : mon champion puis l'adversaire. */
function duelOf(query: string, champions: readonly Named[]): SearchResult | null {
  if (query.includes("#")) return null;
  const words = query.trim().split(/\s+/);
  const versus = words.findIndex((w) => VERSUS.test(w));
  const cuts: [string[], string[]][] =
    versus >= 0 ? [[words.slice(0, versus), words.slice(versus + 1)]] : words.slice(1).map((_, i) => [words.slice(0, i + 1), words.slice(i + 1)]);
  // Sans « vs », une saisie qui est déjà un champion (« Miss Fortune ») n'est pas un duel.
  if (versus < 0 && champions.some((c) => (championScore(c.name, squash(query)) ?? 9) <= 2)) return null;
  let best: { duel: SearchResult; score: number } | null = null;
  for (const [left, right] of cuts) {
    const mine = sided(left, champions);
    const theirs = sided(right, champions);
    if (!mine || !theirs || mine.championId === theirs.championId) continue;
    const score = mine.score + theirs.score;
    const named = (c: Named) => ({ championId: c.championId, name: c.name });
    if (!best || score < best.score) best = { duel: { kind: "duel", mine: named(mine), theirs: named(theirs) }, score };
  }
  return best?.duel ?? null;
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
  const roster = Object.entries(catalog?.championNames ?? {}).map(([id, name]) => ({ championId: Number(id), name }));
  const duel = duelOf(query, roster);
  const champions = roster
    .flatMap(({ championId, name }) => {
      const score = championScore(name, needle);
      return score === null ? [] : [{ score, championId, name }];
    })
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, LANG))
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
  const named = [...(duel ? [duel] : []), ...champions];
  // Un champion nommé passe devant les joueurs dont le pseudo contient ces lettres, sauf Riot ID ou pseudo exact.
  const exact = typed !== null || players.some((p) => squash(p.id.gameName) === needle);
  const first = !exact && roster.some((c) => (championScore(c.name, needle) ?? 9) <= 1);
  return first ? [...named, ...players, ...ranked] : [...players, ...named, ...ranked];
}
