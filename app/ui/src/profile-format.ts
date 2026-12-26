// Mise en forme du profil et de l'historique (rangs, files, durées, KDA).
import type { Catalog } from "./generated/Catalog";
import type { LpPoint } from "./generated/LpPoint";
import type { ProfileErrorKind } from "./generated/ProfileErrorKind";
import type { RankedEntry } from "./generated/RankedEntry";
import { t, dateFormat, numberFormat } from "./i18n";

export const DDRAGON = "https://ddragon.leagueoflegends.com";

const TIERS = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
] as const;

const TIER_FR: Record<string, string> = {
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

const DIVISIONS = ["IV", "III", "II", "I"];
const APEX = 7; // MASTER et au-dessus : pas de division, LP partagés.

export const isApex = (tier: string): boolean => TIERS.indexOf(tier as (typeof TIERS)[number]) >= APEX;

/** `GOLD` → `Or` (valeur inconnue : telle quelle). */
export const tierFr = (tier: string): string => TIER_FR[tier] ?? tier;

/** `Or II`, `Maître` (sans division au sommet). */
export function rankLabel(tier: string, division: string): string {
  return isApex(tier) ? tierFr(tier) : `${tierFr(tier)} ${division}`;
}

/** Clé CSS du palier (`gold`), pour sa couleur. */
export const tierKey = (tier: string): string => tier.toLowerCase();

/**
 * Position sur l'échelle de classement, pour la courbe : 400 par palier,
 * 100 par division, plus les LP. Au sommet (Maître+), les LP s'ajoutent à la
 * base de Maître.
 */
export function ladder(p: Pick<LpPoint, "tier" | "division" | "lp">): number {
  const t = TIERS.indexOf(p.tier as (typeof TIERS)[number]);
  if (t < 0) return p.lp;
  if (t >= APEX) return APEX * 400 + p.lp;
  return t * 400 + Math.max(0, DIVISIONS.indexOf(p.division)) * 100 + p.lp;
}

/**
 * Inverse de `ladder` au début d'une division : libellé de la graduation.
 * Au sommet les LP sont partagés entre Maître, Grand Maître et Challenger
 * (seuils mouvants) : la graduation indique donc `Maître + 400 PL`, jamais un
 * palier qui pourrait être faux.
 */
export function ladderLabel(value: number): string {
  if (value > APEX * 400) return t("ladder.masterPlus", { tier: tierFr("MASTER"), lp: value - APEX * 400 });
  if (value === APEX * 400) return tierFr("MASTER");
  const ti = Math.floor(value / 400);
  const d = Math.floor((value % 400) / 100);
  return rankLabel(TIERS[ti] ?? "IRON", DIVISIONS[d] ?? "IV");
}

export function winRate(wins: number, games: number): number {
  return games > 0 ? wins / games : 0;
}

export const entryGames = (e: RankedEntry): number => e.wins + e.losses;

const QUEUES: Record<number, string> = {
  0: t("queue.custom"),
  400: t("queue.normal"),
  420: t("queue.soloDuo"),
  430: t("queue.normal"),
  440: t("queue.flex"),
  450: "ARAM",
  490: t("queue.quick"),
  700: "Clash",
  720: "Clash ARAM",
  830: t("queue.coop"),
  840: t("queue.coop"),
  850: t("queue.coop"),
  870: t("queue.coop"),
  880: t("queue.coop"),
  890: t("queue.coop"),
  900: "URF",
  1020: t("queue.oneForAll"),
  1300: "Nexus Blitz",
  1700: "Arena",
  1710: "Arena",
  1900: "URF",
};

export const queueName = (id: number): string => QUEUES[id] ?? t("queue.game");

/** `1835` → `30:35`. */
export function duration(s: number): string {
  const whole = Math.floor(s);
  const m = Math.floor(whole / 60);
  return `${m}:${String(whole % 60).padStart(2, "0")}`;
}

const dayYearFmt = dateFormat({ day: "numeric", month: "short", year: "numeric" });
const dayFmt = dateFormat({
  day: "numeric",
  month: "short",
});

/** Fin de la partie : la seule référence des dates affichées (« il y a… », heure, jour). */
export const endedAt = (m: { gameCreation: number; durationS: number }): number => m.gameCreation + m.durationS * 1000;

/** `il y a 5 min`, `il y a 2 h`, `il y a 3 j`, puis la date (`12 nov.`). */
export function since(atMs: number, nowMs: number): string {
  const min = Math.floor(Math.max(0, nowMs - atMs) / 60_000);
  if (min < 1) return t("time.now");
  if (min < 60) return t("time.agoMinutes", { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t("time.agoHours", { n: h });
  const d = Math.floor(h / 24);
  if (d < 30) return t("time.agoDays", { n: d });
  const day = new Date(atMs);
  // Une autre année se dit : sinon l'ordre de la liste paraît faux.
  return day.getFullYear() === new Date(nowMs).getFullYear() ? dayFmt.format(day) : dayYearFmt.format(day);
}

const ratioFmt = numberFormat({
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const oneFmt = numberFormat({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Ratio (K + A) / D ; « Parfait » sans mort. */
export function kdaRatio(k: number, d: number, a: number): string {
  return d === 0 ? t("kda.perfect") : ratioFmt.format((k + a) / d);
}

/** Moyennes par partie : `7,8 / 3,5 / 8,9`. */
export function kdaAverage(k: number, d: number, a: number, games: number): string {
  const g = Math.max(1, games);
  return [k, d, a].map((x) => oneFmt.format(x / g)).join(" / ");
}

/** Sbires par minute : `6,4`. */
export function csPerMin(cs: number, durationS: number): string {
  return oneFmt.format(durationS > 0 ? (cs * 60) / durationS : 0);
}

/** `14 320` → `14,3 k` (insécable). */
export function thousands(n: number): string {
  return n >= 1000 ? `${oneFmt.format(n / 1000)}\u00a0k` : String(n);
}

export const PROFILE_ERROR_TEXT: Record<ProfileErrorKind, string> = {
  unreachable: t("profile.error.unreachable"),
  unauthorized: t("error.unauthorized"),
  not_found: t("profile.error.notFound"),
  invalid_riot_id: t("profile.error.invalidRiotId"),
  rate_limited: t("profile.error.rateLimited"),
  timeout: t("profile.error.timeout"),
  riot_unavailable: t("profile.error.riotUnavailable"),
  server: t("profile.error.server"),
  too_soon: t("profile.error.tooSoon"),
};

/** Message d'une erreur de `getProfile`/`getHistory`/`getLp`. */
export function profileErrorText(err: unknown): string {
  return typeof err === "string" && err in PROFILE_ERROR_TEXT
    ? PROFILE_ERROR_TEXT[err as ProfileErrorKind]
    : PROFILE_ERROR_TEXT.server;
}

/** `Nom#TAG` → `[nom, tag]`, mêmes règles que `RiotId::parse` (crates/shared). */
export function parseRiotId(s: string): { gameName: string; tagLine: string } | null {
  const t = s.trim();
  const at = t.lastIndexOf("#");
  if (at < 0) return null;
  const gameName = t.slice(0, at).trim();
  const tagLine = t.slice(at + 1).trim();
  const len = (x: string) => [...x].length;
  if (len(gameName) < 3 || len(gameName) > 16 || len(tagLine) < 3 || len(tagLine) > 5 || tagLine.includes(" ")) {
    return null;
  }
  return { gameName, tagLine };
}

export function profileIconUrl(catalog: Catalog | null, id: number): string | undefined {
  return catalog?.version ? `${DDRAGON}/cdn/${catalog.version}/img/profileicon/${id}.png` : undefined;
}

/** Portrait : celui du catalogue, sinon déduit du nom Data Dragon de la partie. */
export function championImage(catalog: Catalog | null, id: number, key: string): string | undefined {
  const known = catalog?.championImages[id];
  if (known) return known;
  return catalog?.version && key ? `${DDRAGON}/cdn/${catalog.version}/img/champion/${key}.png` : undefined;
}

/** Nom français du catalogue, sinon le nom Data Dragon (`MonkeyKing`). */
export function championName(catalog: Catalog | null, id: number, key: string): string {
  // Sans catalogue, l'identifiant ne dit rien : on attend les noms.
  // La clé match-v5 de Wukong n'est pas un nom : sans catalogue, on la traduit.
  return catalog?.championNames[id] ?? (key === "MonkeyKing" ? "Wukong" : key || (catalog?.version ? t("champion.unknown") : "…"));
}

/** Bulle d'une rune : son nom, puis ce qu'elle fait quand Data Dragon le dit. */
export const runeTitle = (catalog: Catalog | null, id: number, name: string) => {
  const text = catalog?.runeTexts?.[id];
  return text ? `${name}\n${text}` : name;
};
