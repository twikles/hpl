import type { Role } from "../../generated/Role";
import type { TierEntry } from "../../generated/TierEntry";
import type { TierGrade } from "../../generated/TierGrade";
import { LANG, LOCALE } from "../../i18n";

export type SortKey = "rank" | "champion" | "grade" | "winRate" | "pickRate" | "banRate" | "games";
const GRADES: readonly TierGrade[] = ["S+", "S", "A", "B", "C", "D"];

/** Le tier d'abord : il se gagne dans sa voie, le score n'y départage que des égaux. */
const best = (a: TierEntry, b: TierEntry) => GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || b.score - a.score;

export type SortDir = "asc" | "desc";

export interface Row {
  entry: TierEntry;
  /** Position dans le classement par tier puis score (1 = meilleur), sur la sélection de voie. */
  rank: number;
  name: string;
  /** Part des parties du champion jouée sur cette voie (0-1) ; `null` si inconnue. */
  roleShare: number | null;
}

/** Minuscules sans accents : `Cho'Gath` → `cho'gath`, `Évelynn` → `evelynn`. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase(LOCALE);
}

/** % de jeu de chaque couple champion/voie parmi les parties du champion (toutes voies de la réponse). */
export function roleShares(entries: readonly TierEntry[]): Map<string, number> {
  const total = new Map<number, number>();
  for (const e of entries) total.set(e.championId, (total.get(e.championId) ?? 0) + e.games);
  const out = new Map<string, number>();
  for (const e of entries) {
    const all = total.get(e.championId) ?? 0;
    if (all > 0) out.set(`${e.championId}:${e.role}`, e.games / all);
  }
  return out;
}

interface BuildArgs {
  entries: readonly TierEntry[];
  role: Role | null;
  query: string;
  nameOf(id: number): string;
}

/** Lignes de la voie choisie, classées par tier puis score, filtrées par la recherche. */
export function buildRows({ entries, role, query, nameOf }: BuildArgs): Row[] {
  const shares = roleShares(entries);
  const q = fold(query.trim());
  return entries
    .filter((e) => role === null || e.role === role)
    .slice()
    .sort(best)
    .map((entry, i) => ({
      entry,
      rank: i + 1,
      name: nameOf(entry.championId),
      // Le serveur compte toutes les voies ; un ancien serveur ne le dit pas.
      roleShare: entry.laneShare ?? shares.get(`${entry.championId}:${entry.role}`) ?? null,
    }))
    .filter((r) => q === "" || fold(r.name).includes(q));
}

const VALUE: Record<Exclude<SortKey, "champion">, (r: Row) => number> = {
  rank: (r) => r.rank,
  grade: (r) => -r.rank,
  winRate: (r) => r.entry.winRate,
  pickRate: (r) => r.entry.pickRate,
  banRate: (r) => r.entry.banRate,
  games: (r) => r.entry.games,
};

/** Tri stable par colonne. Le rang et le tier suivent le score : la meilleure valeur est « croissant » pour le rang. */
export function sortRows(rows: readonly Row[], key: SortKey, dir: SortDir): Row[] {
  const sign = dir === "asc" ? 1 : -1;
  const out = rows.slice();
  if (key === "champion") return out.sort((a, b) => sign * a.name.localeCompare(b.name, LANG));
  const val = VALUE[key];
  return out.sort((a, b) => sign * (val(a) - val(b)) || a.rank - b.rank);
}

/** Sens du premier clic sur une colonne : alphabétique et rang montent, les taux descendent. */
export const firstDir = (key: SortKey): SortDir => (key === "champion" || key === "rank" ? "asc" : "desc");
