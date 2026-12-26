import type { Bracket } from "./generated/Bracket";
import type { Labels } from "./generated/Labels";
import type { Role } from "./generated/Role";
import type { Skill } from "./generated/Skill";
import type { StatsErrorKind } from "./generated/StatsErrorKind";
import type { Tier } from "./generated/Tier";
import { t, LOCALE, numberFormat } from "./i18n";

const pctFmt = numberFormat({
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const intFmt = numberFormat();
const pct0Fmt = numberFormat({ style: "percent", maximumFractionDigits: 0 });
/** `0.524` → `52 %` : la sélection n'affiche que des parts entières. */
export const pct0 = (ratio: number): string => pct0Fmt.format(ratio);

/** `0.524` → `52,4 %`. */
export const pct = (ratio: number): string => pctFmt.format(ratio);
/** `18402` → `18 402`. */
export const count = (n: number): string => intFmt.format(n);

/** Les données de Riot numérotent encore 16.24 le patch que le jeu et ses notes appellent 26.24 : on écrit celui du joueur. */
export const patchName = (patch: string): string => patch.replace(/^1[5-9](?=\.\d)/, (major) => String(Number(major) + 10));

/** Nom connu, sinon un libellé générique (les labels omettent les ids qu'ils ne savent pas nommer) : jamais un numéro. */
export function nameOr(names: Record<number, string> | undefined, id: number): string {
  return names?.[id] ?? t("common.unknown");
}

/**
 * Port TS de `complete_skill_path` (crates/shared) : complète le parcours jusqu'au
 * niveau 18. R aux niveaux 6/11/16 (tant qu'il a moins de 3 points), sinon la
 * première compétence de `maxOrder` qui a moins de 5 points.
 */
export function completeSkillPath(prefix: readonly Skill[], maxOrder: readonly [Skill, Skill, Skill]): Skill[] {
  const path = [...prefix];
  const points = (s: Skill) => path.filter((x) => x === s).length;
  while (path.length < 18) {
    const level = path.length + 1;
    let next: Skill;
    if ((level === 6 || level === 11 || level === 16) && points("R") < 3) {
      next = "R";
    } else {
      next = maxOrder.find((s) => points(s) < 5) ?? maxOrder[0];
    }
    path.push(next);
  }
  return path;
}

export const ROLE_BUTTONS: readonly { role: Role }[] = [
  { role: "top" },
  { role: "jungle" },
  { role: "mid" },
  { role: "adc" },
  { role: "support" },
];

/** Même libellé que `Role::label_fr`. */
export const ROLE_LABEL: Record<Role, string> = {
  top: t("role.top"),
  jungle: t("role.jungle"),
  mid: t("role.mid"),
  adc: t("role.adc"),
  support: t("role.support"),
};

export const STATS_ERROR_TEXT: Record<StatsErrorKind, string> = {
  unreachable: t("stats.error.unreachable"),
  no_data: t("stats.error.noData"),
  unauthorized: t("error.unauthorized"),
  server: t("stats.error.server"),
  rate_limited: t("profile.error.rateLimited"),
};

/** Fiabilité de l'échantillon : barre sur une échelle log (100 000 parties = plein). */
export function reliability(games: number, lowData: boolean): { ratio: number; label: string } {
  const ratio = games <= 1 ? 0 : Math.min(1, Math.log10(games) / 5);
  const label = lowData || games < 1000 ? t("reliability.low") : games < 5000 ? t("reliability.medium") : t("reliability.high");
  return { ratio, label };
}

const SMALL_WORDS = new Set(["de", "du", "des", "la", "le", "les", "à", "au", "aux", "et"]);

/** Abréviation d'un nom d'objet pour sa vignette : `Anneau de Doran` → `AD`. */
export function initials(name: string): string {
  if (name.startsWith("#")) return name.slice(1, 5);
  const words = name
    .split(/[\s'’-]+/)
    .filter((w) => w && !SMALL_WORDS.has(w.toLowerCase()) && !/^[dl]$/i.test(w));
  return words
    .slice(0, 2)
    .map((w) => [...w][0]!.toUpperCase())
    .join("");
}

/** Âge d'un import, en français : `il y a 2 s`, `il y a 3 min`, `il y a 1 h`. */
export function ago(atMs: number, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - atMs) / 1000));
  if (s < 60) return t("time.agoSeconds", { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t("time.agoMinutes", { n: m });
  return t("time.agoHours", { n: Math.floor(m / 60) });
}

/**
 * Splash art du champion : celle des labels, sinon déduite du portrait Data
 * Dragon (`…/img/champion/Ahri.png` → `…/cdn/img/champion/splash/Ahri_0.jpg`).
 */
export function splashUrl(labels: Pick<Labels, "championImage" | "championSplash"> | null | undefined): string | null {
  if (!labels) return null;
  if (labels.championSplash) return labels.championSplash;
  const m = /^(https:\/\/ddragon\.leagueoflegends\.com)\/cdn\/[^/]+\/img\/champion\/([A-Za-z0-9]+)\.png$/.exec(
    labels.championImage,
  );
  return m ? `${m[1]}/cdn/img/champion/splash/${m[2]}_0.jpg` : null;
}

/** Écart d'un winrate à 50 %, de −1 (40 % ou moins) à 1 (60 % ou plus). */
export const winrateOffset = (wr: number): number => Math.max(-1, Math.min(1, (wr - 0.5) / 0.1));

/** Tranches de rang des stats, de la plus large à la plus haute (« ce rang et au-dessus »). */
export const BRACKET_OPTIONS: readonly { value: Bracket; label: string }[] = [
  { value: "ALL", label: t("bracket.all") },
  { value: "SILVER", label: t("bracket.silver") },
  { value: "GOLD", label: t("bracket.gold") },
  { value: "PLATINUM", label: t("bracket.platinum") },
  { value: "EMERALD", label: t("bracket.emerald") },
  { value: "DIAMOND", label: t("bracket.diamond") },
  { value: "MASTER", label: t("bracket.master") },
];

export const TIER_LABELS: Record<Tier, string> = {
  IRON: t("tier.iron"),
  BRONZE: t("tier.bronze"),
  SILVER: t("tier.silver"),
  GOLD: t("tier.gold"),
  PLATINUM: t("tier.platinum"),
  EMERALD: t("tier.emerald"),
  DIAMOND: t("tier.diamond"),
  MASTER: t("tier.master"),
  GRANDMASTER: t("tier.grandmaster"),
  CHALLENGER: t("tier.challenger"),
};

/** Plus bas palier d'une tranche (`ALL` commence au fer). */
const BRACKET_MIN_TIER: Record<Bracket, Tier> = {
  ALL: "IRON",
  SILVER: "SILVER",
  GOLD: "GOLD",
  PLATINUM: "PLATINUM",
  EMERALD: "EMERALD",
  DIAMOND: "DIAMOND",
  MASTER: "MASTER",
};

/**
 * Libellé court de l'en-tête : « or+ », « tous »… ; avec un palier maximum
 * (Auto), la tranche bornée : « argent–or », « fer–argent ».
 */
export function bracketTag(b: Bracket, max?: Tier | null): string {
  const label = max
    ? `${TIER_LABELS[BRACKET_MIN_TIER[b]]}–${TIER_LABELS[max]}`
    : (BRACKET_OPTIONS.find((o) => o.value === b)?.label ?? b);
  return label.toLocaleLowerCase(LOCALE);
}

/** Sous ce nombre de parties, un winrate ne se colore ni en bien ni en mal. */
export const MIN_TONED_GAMES = 50;
export const toned = (games: number): boolean => games >= MIN_TONED_GAMES;

/** Écart signé : « +18 », « −18 », « ±0 ». */
export const signed = (n: number): string => `${n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1"}${count(Math.abs(n))}`;

/** Classe d'un écart signé ; aucune (neutre) pour 0. */
export const signClass = (n: number, up: string, down: string): string | undefined => (n > 0 ? up : n < 0 ? down : undefined);
