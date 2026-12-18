// Mise en forme du profil et de l'historique (rangs, files, durées, KDA).
import type { Catalog } from "./generated/Catalog";
import type { LpPoint } from "./generated/LpPoint";
import type { ProfileErrorKind } from "./generated/ProfileErrorKind";
import type { RankedEntry } from "./generated/RankedEntry";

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
  IRON: "Fer",
  BRONZE: "Bronze",
  SILVER: "Argent",
  GOLD: "Or",
  PLATINUM: "Platine",
  EMERALD: "Émeraude",
  DIAMOND: "Diamant",
  MASTER: "Maître",
  GRANDMASTER: "Grand maître",
  CHALLENGER: "Challenger",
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
  if (value > APEX * 400) return `${tierFr("MASTER")} + ${value - APEX * 400} PL`;
  if (value === APEX * 400) return tierFr("MASTER");
  const t = Math.floor(value / 400);
  const d = Math.floor((value % 400) / 100);
  return rankLabel(TIERS[t] ?? "IRON", DIVISIONS[d] ?? "IV");
}

export function winRate(wins: number, games: number): number {
  return games > 0 ? wins / games : 0;
}

export const entryGames = (e: RankedEntry): number => e.wins + e.losses;

const QUEUES: Record<number, string> = {
  0: "Personnalisée",
  400: "Normale",
  420: "Classée solo/duo",
  430: "Normale",
  440: "Classée flexible",
  450: "ARAM",
  490: "Partie rapide",
  700: "Clash",
  720: "Clash ARAM",
  830: "Contre l'IA",
  840: "Contre l'IA",
  850: "Contre l'IA",
  870: "Contre l'IA",
  880: "Contre l'IA",
  890: "Contre l'IA",
  900: "URF",
  1020: "Un pour tous",
  1300: "Nexus Blitz",
  1700: "Arena",
  1710: "Arena",
  1900: "URF",
};

export const queueName = (id: number): string => QUEUES[id] ?? "Partie";

/** `1835` → `30:35`. */
export function duration(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

const dayFmt = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
});

/** `il y a 5 min`, `il y a 2 h`, `il y a 3 j`, puis la date (`12 nov.`). */
export function since(atMs: number, nowMs: number): string {
  const min = Math.floor(Math.max(0, nowMs - atMs) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `il y a ${d} j`;
  return dayFmt.format(new Date(atMs));
}

const ratioFmt = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const oneFmt = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Ratio (K + A) / D ; « Parfait » sans mort. */
export function kdaRatio(k: number, d: number, a: number): string {
  return d === 0 ? "Parfait" : ratioFmt.format((k + a) / d);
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

/** `14 320` → `14,3 k`. */
export function thousands(n: number): string {
  return n >= 1000 ? `${oneFmt.format(n / 1000)} k` : String(n);
}

export const PROFILE_ERROR_TEXT: Record<ProfileErrorKind, string> = {
  unreachable: "Serveur HPL injoignable. Vérifie l'adresse dans Réglages.",
  unauthorized: "Clé d'accès refusée par le serveur.",
  not_found: "Aucun joueur avec ce Riot ID sur EUW.",
  invalid_riot_id: "Riot ID invalide : écris-le sous la forme Nom#TAG.",
  rate_limited: "Riot limite les demandes pour le moment. Réessaie dans un instant.",
  timeout: "Riot met du temps à répondre, réessaie dans un instant.",
  riot_unavailable: "L'API Riot ne répond pas pour le moment, réessaie plus tard.",
  server: "Le serveur n'a pas pu répondre. Il est peut-être à mettre à jour.",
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
  return catalog?.championNames[id] ?? (key || `#${id}`);
}
