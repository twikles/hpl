import { pct } from "../../format";
import { type TKey, numberFormat } from "../../i18n";
import type { MetricId } from "./tiles-format";

export const LABEL: Record<MetricId, TKey> = {
  score: "tiles.score",
  kda: "tiles.kda",
  kp: "tiles.kp",
  csMin: "tiles.csMin",
  dmgMin: "tiles.dmgMin",
  dmgShare: "tiles.dmgShare",
  goldMin: "tiles.goldMin",
  visionMin: "tiles.visionMin",
};

/** Libellé court visible ; le libellé complet reste lu par les lecteurs d'écran. */
export const SHORT: Record<MetricId, TKey> = {
  score: "tiles.short.score",
  kda: "tiles.kda",
  kp: "tiles.short.kp",
  csMin: "tiles.short.csMin",
  dmgMin: "tiles.short.dmgMin",
  dmgShare: "tiles.short.dmgShare",
  goldMin: "tiles.short.goldMin",
  visionMin: "tiles.short.visionMin",
};

const num1 = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num2 = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = numberFormat({ maximumFractionDigits: 0 });
const signed = (f: Intl.NumberFormat, v: number) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + f.format(Math.abs(v));

/** Valeur et écart signé, dans l'unité de la tuile. */
export function fmt(id: MetricId): { value(v: number): string; delta(v: number): string } {
  switch (id) {
    case "kda":
      return { value: (v) => num2.format(v), delta: (v) => signed(num2, v) };
    case "csMin":
    case "visionMin":
      return { value: (v) => num1.format(v), delta: (v) => signed(num1, v) };
    case "score":
    case "goldMin":
    case "dmgMin":
      return { value: (v) => int.format(v), delta: (v) => signed(int, v) };
    default:
      return { value: (v) => pct(v), delta: (v) => `${signed(num1, v * 100)}\u00a0pt` };
  }
}
