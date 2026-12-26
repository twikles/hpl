import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { scoreOf } from "./score-format";

/** Fenêtre du tableau de bord : les N dernières parties jouées (remakes exclus). */
export const WINDOW = 30;
/** Parties récentes comparées à celles qui les précèdent dans la fenêtre. */
export const RECENT = 5;
/** En dessous, les tuiles sont masquées : une moyenne sur 2 parties ne dit rien. */
export const MIN_GAMES = 3;

export type MetricId = "score" | "kda" | "kp" | "csMin" | "dmgMin" | "dmgShare" | "goldMin" | "visionMin";

/** Chiffres bruts d'une partie pour le joueur, avec ceux de son équipe. */
export interface Game {
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  damage: number;
  gold: number;
  /** Score de vision ; `null` sur une partie stockée avant l'ajout de la vision. */
  vision: number | null;
  durationS: number;
  teamKills: number;
  teamDamage: number;
  /** Note /100 de la partie ; `null` sans note (ancien serveur). */
  score: number | null;
}

/** Les parties du joueur, de la plus récente à la plus ancienne ; remakes et parties sans le joueur écartés. */
export function gamesOf(matches: readonly MatchSummary[], puuid: string, scores?: readonly MatchScores[]): Game[] {
  const out: Game[] = [];
  for (const m of matches) {
    if (m.remake || m.durationS <= 0) continue;
    const me = m.participants.find((p) => p.puuid === puuid);
    if (!me) continue;
    // Sur un ancien corps de partie, les dix valent 0 : ce n'est pas « aucune vision » (même règle que le serveur).
    const hasVision = m.participants.some((p) => p.visionScore > 0 || p.wardsPlaced > 0 || p.wardsKilled > 0 || p.controlWardsPlaced > 0);
    const team = m.participants.filter((p) => p.teamId === me.teamId);
    out.push({
      kills: me.kills,
      deaths: me.deaths,
      assists: me.assists,
      cs: me.cs,
      damage: me.damage,
      gold: me.gold,
      vision: hasVision ? me.visionScore : null,
      durationS: m.durationS,
      teamKills: team.reduce((s, p) => s + p.kills, 0),
      teamDamage: team.reduce((s, p) => s + p.damage, 0),
      score: scoreOf(scores, m.matchId, puuid)?.points ?? null,
    });
  }
  return out;
}

/** Valeur d'une partie ; `null` quand le dénominateur manque (équipe sans kill, sans dégâts) ou que la part dépasse 100 %. */
export function perGame(id: MetricId, g: Game): number | null {
  switch (id) {
    case "score":
      return g.score;
    case "kda":
      return (g.kills + g.assists) / Math.max(1, g.deaths);
    case "kp":
      return g.teamKills > 0 && g.kills + g.assists <= g.teamKills ? (g.kills + g.assists) / g.teamKills : null;
    case "csMin":
      return (g.cs * 60) / g.durationS;
    case "dmgMin":
      return (g.damage * 60) / g.durationS;
    case "dmgShare":
      return g.teamDamage > 0 && g.damage <= g.teamDamage ? g.damage / g.teamDamage : null;
    case "goldMin":
      return (g.gold * 60) / g.durationS;
    case "visionMin":
      return g.vision === null ? null : (g.vision * 60) / g.durationS;
  }
}

/** Moyenne sur des parties ; le KDA est celui des totaux (une partie sans mort ne l'emporte pas). */
export function average(id: MetricId, games: readonly Game[]): number | null {
  if (id === "kda") {
    if (games.length === 0) return null;
    const sum = (f: (g: Game) => number) => games.reduce((s, g) => s + f(g), 0);
    return (sum((g) => g.kills) + sum((g) => g.assists)) / Math.max(1, sum((g) => g.deaths));
  }
  const vals = games.map((g) => perGame(id, g)).filter((v): v is number => v !== null);
  return vals.length === 0 ? null : vals.reduce((s, v) => s + v, 0) / vals.length;
}

export interface Tile {
  id: MetricId;
  value: number;
  /** Écart des RECENT dernières parties à la moyenne des parties précédentes de la fenêtre ; `null` sans assez de parties. */
  delta: number | null;
  /** Nombre de parties précédentes comparées. */
  priorCount: number;
  /** Valeurs par partie, de la plus ancienne à la plus récente (parties sans valeur écartées). */
  series: number[];
}

export const METRICS: readonly MetricId[] = ["score", "kda", "kp", "csMin", "dmgMin", "dmgShare", "goldMin", "visionMin"];

/** Tuiles de la fenêtre ; vide sous `MIN_GAMES`. */
export function buildTiles(all: readonly Game[]): Tile[] {
  const games = all.slice(0, WINDOW);
  if (games.length < MIN_GAMES) return [];
  const tiles: Tile[] = [];
  for (const id of METRICS) {
    const series = games
      .map((g) => perGame(id, g))
      .filter((v): v is number => v !== null)
      .reverse();
    // Le seuil porte sur les valeurs de la tuile, pas sur les parties : 2 notes sur 30 parties ne font pas une tuile.
    if (series.length < MIN_GAMES) continue;
    const value = average(id, games);
    if (value === null) continue;
    const prior = games.slice(RECENT);
    const recent = prior.length >= MIN_GAMES ? average(id, games.slice(0, RECENT)) : null;
    const before = recent === null ? null : average(id, prior);
    tiles.push({
      id,
      value,
      delta: recent === null || before === null ? null : recent - before,
      priorCount: prior.length,
      series,
    });
  }
  return tiles;
}
