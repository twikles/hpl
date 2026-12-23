import { numberFormat } from "../../i18n";
const deltaFmt = numberFormat({ maximumFractionDigits: 1, signDisplay: "exceptZero" });

/** Écart de taux (ratio) en points : `0.012` → `+1,2 pt` (insécable) ; `null` → tiret. */
export function deltaPoints(d: number | null): string {
  return d === null ? "\u2014" : `${deltaFmt.format(d * 100)}\u00a0pt`;
}

/** Nombre de parties qu'on juge suffisant pour que la méta soit lisible. */
export const ENOUGH_MATCHES = 1000;
