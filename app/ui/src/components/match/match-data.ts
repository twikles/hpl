import { pct } from "../../format";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { ParticipantExtras } from "../../generated/ParticipantExtras";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PlayerScore } from "../../generated/PlayerScore";
import { t, type TKey, numberFormat } from "../../i18n";
import { duration, kdaRatio, thousands } from "../../profile-format";
import { fold } from "../tierlist/format";

/** La partie ouverte dans l'écran de détail : tout vient de l'historique déjà chargé. */
export interface OpenMatch {
  match: MatchSummary;
  /** Notes des joueurs ; absentes avec un ancien serveur ou une partie annulée. */
  scores?: PlayerScore[];
  /** Joueur dont on lisait l'historique. */
  puuid: string;
}

export const UNKNOWN = "—";

/**
 * Les champs étendus valent 0 / faux / vide sur un ancien corps de partie : un
 * zéro n'y est donc pas fiable. Une page de runes, un score de vision ou des
 * dégâts subis non nuls prouvent que le corps les contient. Faux négatif rare,
 * assumé : si les runes n'ont pas été extraites et que vision, dégâts subis et
 * soins valent vraiment 0, la ligne s'affiche en tirets.
 */
export function hasExtended(p: MatchParticipant): boolean {
  return (
    p.perks.length > 0 ||
    p.primaryStyle > 0 ||
    p.visionScore > 0 ||
    p.wardsPlaced > 0 ||
    p.damageTaken > 0 ||
    p.healing > 0
  );
}

/** Les dix joueurs, équipe bleue puis rouge. */
export const ordered = (m: MatchSummary): MatchParticipant[] => [...m.participants].sort((a, b) => a.teamId - b.teamId);

const sum = (list: readonly MatchParticipant[], f: (p: MatchParticipant) => number) => list.reduce((n, p) => n + f(p), 0);

export function sideTotals(m: MatchSummary, teamId: number) {
  const players = m.participants.filter((p) => p.teamId === teamId);
  return {
    kills: sum(players, (p) => p.kills),
    deaths: sum(players, (p) => p.deaths),
    assists: sum(players, (p) => p.assists),
    gold: sum(players, (p) => p.gold),
    damage: sum(players, (p) => p.damage),
    taken: sum(players, (p) => p.damageTaken),
    vision: players.every(hasExtended) ? sum(players, (p) => p.visionScore) : null,
  };
}

/** Part d'un tout ; `null` sans total, ou si la part le dépasse (données incohérentes). */
const share = (part: number, whole: number) => (whole > 0 && part <= whole ? part / whole : null);

/** (éliminations + assistances) / éliminations de l'équipe ; `null` si l'équipe n'en a aucune. */
export const killParticipation = (p: MatchParticipant, m: MatchSummary): number | null =>
  share(p.kills + p.assists, sideTotals(m, p.teamId).kills);

export const perMinute = (value: number, durationS: number): number => (durationS > 0 ? (value * 60) / durationS : 0);

const oneFmt = numberFormat({ maximumFractionDigits: 1 });
export const one = (n: number) => oneFmt.format(n);

export interface StatRow {
  id: string;
  label: string;
  values: string[];
  best: boolean[];
}
export interface StatGroup {
  id: string;
  label: string;
  rows: StatRow[];
}

type Raw = number | null;

/** Toutes les stats disponibles, rangées par catégorie, une valeur par joueur (ordre de `ordered`). */
export function statGroups(m: MatchSummary): StatGroup[] {
  const players = ordered(m);
  const totals = new Map([100, 200].map((id) => [id, sideTotals(m, id)]));
  const team = (p: MatchParticipant) => totals.get(p.teamId) ?? sideTotals(m, p.teamId);
  const ext = (f: (p: MatchParticipant) => number) => (p: MatchParticipant): Raw => (hasExtended(p) ? f(p) : null);
  const min = (f: (p: MatchParticipant) => Raw) => (p: MatchParticipant): Raw => {
    const v = f(p);
    return v === null ? null : perMinute(v, m.durationS);
  };

  /** Chiffres détaillés : tirets quand la partie ne les porte pas. */
  const more = (f: (x: ParticipantExtras) => number) => (p: MatchParticipant): Raw => (p.extras ? f(p.extras) : null);
  const at = (list: (x: ParticipantExtras) => number[], i: number) => more((x) => list(x)[i] ?? 0);
  const clock = (n: number) => duration(n);

  const row = (
    id: string,
    label: TKey,
    value: (p: MatchParticipant) => Raw,
    format: (n: number, p: MatchParticipant) => string = (n) => thousands(n),
    lower = false,
  ): StatRow => {
    const raw = players.map(value);
    const known = raw.filter((v): v is number => v !== null);
    const top = known.length === 0 ? null : lower ? Math.min(...known) : Math.max(...known);
    // Tout le monde à égalité (souvent à zéro) : rien à mettre en avant.
    const flat = known.every((v) => v === top);
    return {
      id,
      label: t(label),
      values: raw.map((v, i) => (v === null ? UNKNOWN : format(v, players[i]!))),
      best: raw.map((v) => !flat && v !== null && v === top),
    };
  };
  const flag = (id: string, label: TKey, value: (p: MatchParticipant) => number): StatRow =>
    row(id, label, ext(value), (n) => t(n === 2 ? "extstats.yes" : n === 1 ? "extstats.assist" : "extstats.no"));
  const percent = (n: number) => pct(n);
  const decimal = (n: number) => one(n);
  const group = (id: string, label: TKey, rows: StatRow[]): StatGroup => ({ id, label: t(label), rows });

  return [
    group("combat", "game.cat.combat", [
      row("kills", "game.row.kills", (p) => p.kills, String),
      row("deaths", "game.row.deaths", (p) => p.deaths, String, true),
      row("assists", "game.row.assists", (p) => p.assists, String),
      row("kda", "game.row.kda", (p) => (p.kills + p.assists) / Math.max(1, p.deaths), (_, p) => kdaRatio(p.kills, p.deaths, p.assists)),
      row("kp", "game.row.kp", (p) => share(p.kills + p.assists, team(p).kills), percent),
      row("largestSpree", "extstats.largestSpree", (p) => (hasExtended(p) ? p.largestKillingSpree : null), String),
      row("sprees", "extstats.sprees", more((x) => x.killingSprees), String),
      row("largestMulti", "extstats.largestMulti", ext((p) => p.largestMultiKill), String),
      row("doubles", "extstats.doubles", ext((p) => p.doubleKills), String),
      row("triples", "extstats.triples", ext((p) => p.tripleKills), String),
      row("quadras", "extstats.quadras", ext((p) => p.quadraKills), String),
      row("pentas", "extstats.pentas", ext((p) => p.pentaKills), String),
      flag("firstBlood", "extstats.firstBlood", (p) => (p.firstBlood ? 2 : p.firstBloodAssist ? 1 : 0)),
      row("ccTime", "extstats.ccTime", more((x) => x.ccTimeS), clock),
      row("timeDead", "extstats.timeDead", more((x) => x.timeDeadS), clock, true),
      row("longestAlive", "extstats.longestAlive", more((x) => x.longestAliveS), clock),
    ]),
    group("damage", "game.cat.damage", [
      row("damage", "game.row.damage", (p) => p.damage),
      row("physical", "extstats.physical", more((x) => x.physicalDamage)),
      row("magic", "extstats.magic", more((x) => x.magicDamage)),
      row("trueDamage", "extstats.trueDamage", more((x) => x.trueDamage)),
      row("critical", "extstats.critical", more((x) => x.largestCritical)),
      row("objectiveDamage", "extstats.objectiveDamage", ext((p) => p.objectiveDamage)),
      row("turretDamage", "extstats.turretDamage", ext((p) => p.turretDamage)),
    ]),
    group("taken", "game.cat.taken", [
      row("damageTaken", "extstats.damageTaken", ext((p) => p.damageTaken)),
      row("damageMitigated", "extstats.damageMitigated", ext((p) => p.damageMitigated)),
      row("healing", "extstats.healing", ext((p) => p.healing)),
      row("healsOnAllies", "extstats.healsOnAllies", ext((p) => p.healsOnAllies)),
    ]),
    group("vision", "game.cat.vision", [
      row("visionScore", "extstats.visionScore", ext((p) => p.visionScore), String),
      row("wardsPlaced", "extstats.wardsPlaced", ext((p) => p.wardsPlaced), String),
      row("wardsKilled", "extstats.wardsKilled", ext((p) => p.wardsKilled), String),
      row("controlWards", "extstats.controlWards", ext((p) => p.controlWardsPlaced), String),
    ]),
    group("income", "game.cat.income", [
      row("gold", "game.row.gold", (p) => p.gold),
      row("cs", "game.row.cs", (p) => p.cs, String),
      row("level", "game.row.level", (p) => p.championLevel, String),
      row("goldSpent", "extstats.goldSpent", more((x) => x.goldSpent)),
      row("items", "extstats.itemsPurchased", more((x) => x.itemsPurchased), String),
      row("consumables", "extstats.consumables", more((x) => x.consumablesPurchased), String),
      row("jungle", "extstats.jungleCs", more((x) => x.jungleCs), String),
    ]),
    group("objectives", "game.cat.objectives", [
      row("turrets", "extstats.turrets", ext((p) => p.turretsDestroyed), String),
      row("inhibitors", "extstats.inhibitors", ext((p) => p.inhibitorsDestroyed), String),
      row("dragons", "extstats.dragons", ext((p) => p.dragons), String),
      row("barons", "extstats.barons", ext((p) => p.barons), String),
      flag("firstTower", "extstats.firstTower", (p) => (p.firstTower ? 2 : 0)),
    ]),
    group("casts", "game.cat.casts", [
      row("castQ", "extstats.castQ", at((x) => x.spellCasts, 0), String),
      row("castW", "extstats.castW", at((x) => x.spellCasts, 1), String),
      row("castE", "extstats.castE", at((x) => x.spellCasts, 2), String),
      row("castR", "extstats.castR", at((x) => x.spellCasts, 3), String),
      row("castD", "extstats.castD", at((x) => x.summonerCasts, 0), String),
      row("castF", "extstats.castF", at((x) => x.summonerCasts, 1), String),
      row("pings", "extstats.pings", more((x) => x.pings.reduce((n, v) => n + v, 0)), String),
    ]),
    group("share", "game.cat.share", [
      row("damageShare", "game.row.damageShare", (p) => share(p.damage, team(p).damage), percent),
      row("goldShare", "game.row.goldShare", (p) => share(p.gold, team(p).gold), percent),
      row("takenShare", "game.row.takenShare", (p) => (hasExtended(p) ? share(p.damageTaken, team(p).taken) : null), percent),
    ]),
    group("perMin", "game.cat.perMin", [
      row("damagePerMin", "game.row.damagePerMin", min((p) => p.damage), (n) => thousands(Math.round(n))),
      row("gpm", "game.row.gpm", min((p) => p.gold), (n) => String(Math.round(n))),
      row("cspm", "game.row.cspm", min((p) => p.cs), decimal),
      row("vpm", "game.row.vpm", min(ext((p) => p.visionScore)), decimal),
      row("tpm", "game.row.tpm", min(ext((p) => p.damageTaken)), (n) => thousands(Math.round(n))),
    ]),
  ];
}

/** Stats dont le nom ou la catégorie contient la recherche (sans accents ni casse). */
export function filterGroups(groups: readonly StatGroup[], query: string): StatGroup[] {
  const q = fold(query.trim());
  if (q === "") return [...groups];
  return groups
    .map((g) => (fold(g.label).includes(q) ? g : { ...g, rows: g.rows.filter((r) => fold(r.label).includes(q)) }))
    .filter((g) => g.rows.length > 0);
}
