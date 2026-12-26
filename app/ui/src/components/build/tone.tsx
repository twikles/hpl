import { pct, toned } from "../../format";
import { t } from "../../i18n";

export type BuildTone = "up" | "down" | null;

/**
 * Couleur d'un taux de build : son écart à la moyenne du champion sur les mêmes
 * parties à trois objets (les builds finis gagnent plus que 50 %). Neutre sans
 * cette moyenne, à égalité ou sur un petit échantillon.
 */
export function buildTone(winRate: number, games: number, baseline: number | undefined): BuildTone {
  // Comparés tels qu'ils s'écrivent, au dixième de point.
  const written = (rate: number) => Math.round(rate * 1000);
  if (baseline === undefined || !toned(games) || written(winRate) === written(baseline)) return null;
  return winRate > baseline ? "up" : "down";
}

/** La même chose en toutes lettres ; `null` sans moyenne. */
export function baselineNote(tone: BuildTone, baseline: number | undefined): string | null {
  if (baseline === undefined) return null;
  const average = t("uxmeta.baseline", { rate: pct(baseline) });
  return tone ? `${t(tone === "up" ? "uxmeta.above" : "uxmeta.below")} · ${average}` : average;
}

/** Repère lisible sans la couleur. */
export const ToneMark = ({ tone }: { tone: BuildTone }) => tone && <span aria-hidden="true">{tone === "up" ? "▲ " : "▼ "}</span>;
