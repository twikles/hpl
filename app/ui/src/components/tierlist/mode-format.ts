import { count } from "../../format";
import { t } from "../../i18n";
import type { GameMode } from "../../generated/GameMode";

const dayFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

export const MODE_LABEL: Record<GameMode, "tierlist.tab.aram" | "tierlist.tab.flex"> = { aram: "tierlist.tab.aram", flex: "tierlist.tab.flex" };

/** « N parties collectées depuis le … » : chaque file dit sa taille et son début. */
export const collected = (matches: number, sinceMs: number | null): string =>
  sinceMs === null ? t("modes.collected", { n: count(matches) }) : t("modes.collectedSince", { n: count(matches), date: dayFmt.format(sinceMs) });
