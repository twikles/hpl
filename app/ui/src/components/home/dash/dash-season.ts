// Ce que le tableau de bord montre de la saison, et comment il nomme sa source.
import type { QueueKey } from "../../../filters";
import type { Role } from "../../../generated/Role";
import type { SeasonStats } from "../../../generated/SeasonStats";
import { t, plural } from "../../../i18n";
import type { ChampionResult, RoleResult } from "../../profile/dashboard-format";
import type { Season } from "../../season/useSeasonStats";

const ROLE_ORDER: readonly Role[] = ["top", "jungle", "mid", "adc", "support"];

/**
 * Le bilan de saison, dès qu'il en dit au moins autant que les `recent`
 * dernières parties de la même file ; `null` sinon (rien d'importé, ou import
 * à peine commencé).
 */
export function usableSeason(stats: SeasonStats | null, recent: number): SeasonStats | null {
  if (!stats || stats.games === 0) return null;
  return stats.import.state === "complete" || stats.games >= recent ? stats : null;
}

export const seasonChampions = (s: SeasonStats): { top: ChampionResult[]; rest: ChampionResult[] } => ({
  top: s.champions.slice(0, 3),
  rest: s.champions.slice(3),
});

/**
 * La saison à une seule voie. `null` quand un serveur plus ancien compte ces parties
 * sans donner leurs champions.
 */
export function seasonAt(s: SeasonStats, role: Role): SeasonStats | null {
  const at = s.roles.find((r) => r.role === role);
  const champions = at?.champions ?? [];
  if (at && at.games > 0 && champions.length === 0) return null;
  return { ...s, games: at?.games ?? 0, wins: at?.wins ?? 0, losses: (at?.games ?? 0) - (at?.wins ?? 0), champions };
}

/** KDA et sbires par minute d'un bilan, moyennes de ses champions pondérées par leurs parties. */
export function seasonFigures({ games, wins, champions }: SeasonStats) {
  const mean = (f: (c: SeasonStats["champions"][number]) => number) => champions.reduce((n, c) => n + f(c) * c.games, 0) / Math.max(1, games);
  return { games, winRate: wins / Math.max(1, games), kda: mean((c) => c.avgKills + c.avgAssists) / Math.max(1 / Math.max(1, games), mean((c) => c.avgDeaths)), csMin: mean((c) => c.csPerMin) };
}

/** Toujours les cinq rôles, de Top à Support. */
export const seasonRoles = (s: SeasonStats): RoleResult[] =>
  ROLE_ORDER.map((role) => {
    const at = s.roles.find((r) => r.role === role);
    const games = at?.games ?? 0;
    const wins = at?.wins ?? 0;
    return { role, games, wins, winRate: games > 0 ? wins / games : null };
  });

/** « Tout » n'a que les files de la Faille : le bilan de saison ignore l'ARAM, dit dans le libellé. */
export const seasonSource = (s: SeasonStats, queue: QueueKey): string =>
  t(queue === "all" ? "dash.source.seasonRift" : "dash.source.season", { n: s.games, unit: t(plural(s.games) ? "games.many" : "games.one") });

/** « 27 dernières parties », ou « 12 sur les 40 dernières parties » quand un filtre en écarte. */
export const recentSource = (n: number, scanned: number): string =>
  n === scanned ? t(plural(n) ? "dash.count" : "dash.countOne", { n }) : t("dash.countOf", { n, total: scanned });

/**
 * La ligne du bloc des champions : source des chiffres et avancement de l'import.
 * Pendant l'import, l'avancement remplace le nombre de parties de la saison (une seule
 * ligne tient ; ce nombre reste sous les rôles).
 */
export function championsLine(season: Season, shown: SeasonStats | null, queue: QueueKey, recent: string): string {
  if (!shown) return [recent, seasonNote(season)].filter(Boolean).join(" · ");
  const { state, imported, total } = shown.import;
  if (state !== "importing") return seasonSource(shown, queue);
  return t(queue === "all" ? "dash.season.importingRift" : "dash.season.importing", { imported, total });
}

/** Pourquoi la saison ne peut pas être choisie (quand `usableSeason` la refuse). */
export function seasonReason(season: Season): string {
  if (!season.stats) return season.error ? t("dash.season.unavailable") : t("dash.season.reading");
  return seasonNote(season) || t("dash.season.empty");
}

/** Où en est l'import, ou pourquoi il n'y en a pas ; vide quand il n'y a rien à dire. */
function seasonNote({ stats, error }: Season): string {
  if (!stats) return error ? t("dash.season.unavailable") : "";
  const { state, imported, total } = stats.import;
  switch (state) {
    case "listing":
      return t("dash.season.listing");
    case "importing":
      return t("dash.season.importing", { imported, total });
    case "full":
      return t("dash.season.full");
    case "throttled":
      return t("dash.season.throttled");
    case "disabled":
      return t("dash.season.disabled");
    case "complete":
    case "not_requested":
      return "";
  }
}
