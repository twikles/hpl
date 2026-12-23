// Un point à travailler, tiré de l'écart entre ses parties et la moyenne de son rang
// (même champion, même rôle, classée solo). Que des données déjà chargées ; après la partie seulement.
import type { RankAverages } from "../../generated/RankAverages";
import type { Role } from "../../generated/Role";
import { measure, metric, MIN_SIDE, type LensGame, type MetricId } from "../lens/metrics";

export const SOLO = 420;
/** En dessous, l'écart vient trop facilement du hasard : on ne dit rien. */
export const MIN_MINE = MIN_SIDE;
/** Retard retenu : au moins 5 % de la moyenne et une erreur type. */
const MIN_RELATIVE = 0.05;
const MIN_Z = 1;

export type FocusId = Extract<MetricId, "deaths" | "csMin" | "dmgMin" | "visionMin">;
export type Confidence = "low" | "medium" | "high";

export interface Gap {
  id: FocusId;
  mine: number;
  reference: number;
  games: number;
  /** Retard en erreurs types ; négatif : mieux que la moyenne. */
  z: number;
  behind: boolean;
  confidence: Confidence;
}

/** Un support ne se juge ni sur ses sbires ni sur ses dégâts. */
const idsFor = (role: Role): FocusId[] => (role === "support" ? ["deaths", "visionMin"] : ["deaths", "csMin", "dmgMin", "visionMin"]);

const perGame = (id: FocusId, games: readonly LensGame[]): number[] =>
  games.map((g) => measure(id, [g]).value).filter((v): v is number => v !== null);

/** Écarts du plus net au moins net ; vide si l'effectif est trop faible. */
export function compare(games: readonly LensGame[], averages: RankAverages, role: Role): Gap[] {
  if (averages.lowData) return [];
  return idsFor(role)
    .flatMap((id): Gap[] => {
      const values = perGame(id, games);
      const mine = measure(id, games).value;
      const reference = averages[metric(id).rank!];
      if (values.length < MIN_MINE || mine === null || !(reference > 0)) return [];
      const n = values.length;
      const mean = values.reduce((s, v) => s + v, 0) / n;
      const error = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) / n);
      const deficit = metric(id).lower ? mine - reference : reference - mine;
      const z = error > 0 ? deficit / error : Math.sign(deficit) * Number.MAX_SAFE_INTEGER;
      const behind = z >= MIN_Z && deficit / reference >= MIN_RELATIVE;
      const confidence: Confidence = Math.abs(z) < 2 ? "low" : n < 2 * MIN_MINE ? "medium" : "high";
      return [{ id, mine, reference, games: n, z, behind, confidence }];
    })
    .sort((a, b) => b.z - a.z);
}

/** Le point proposé et jusqu'à 3 autres au choix ; `null` sans écart net. */
export function suggest(gaps: readonly Gap[]): { main: Gap; others: Gap[] } | null {
  const main = gaps[0]?.behind ? gaps[0] : gaps.find((g) => g.behind);
  return main ? { main, others: gaps.filter((g) => g !== main).slice(0, 3) } : null;
}

export interface Focus {
  id: FocusId;
  championId: number;
  championName: string;
  role: Role;
  /** Début de la dernière partie connue au moment du choix : le suivi commence après. */
  since: number;
  baseline: number;
  reference: number;
}

export function followUp(games: readonly LensGame[], focus: Focus): { games: number; mean: number | null; values: number[] } {
  const next = games
    .filter((g) => g.queueId === SOLO && g.championId === focus.championId && g.role === focus.role && g.at > focus.since)
    .sort((a, b) => a.at - b.at);
  return { games: next.length, mean: measure(focus.id, next).value, values: perGame(focus.id, next) };
}

// Gardé sur ce PC, un point suivi par compte.
const KEY = "hpl.focus";

function stored(): Record<string, Focus> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" ? (value as Record<string, Focus>) : {};
  } catch {
    return {};
  }
}

export function readFocus(account: string): Focus | null {
  const f = stored()[account.toLowerCase()];
  return f && ["deaths", "csMin", "dmgMin", "visionMin"].includes(f.id) && typeof f.since === "number" ? f : null;
}

export function writeFocus(account: string, focus: Focus | null): void {
  const all = stored();
  if (focus) all[account.toLowerCase()] = focus;
  else delete all[account.toLowerCase()];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Stockage indisponible : le suivi est facultatif.
  }
}
