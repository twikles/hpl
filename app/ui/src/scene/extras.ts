import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionStats } from "../generated/ChampionStats";

/** Objets hors du build principal, les plus pris d'abord. `share` : part des parties,
 * `null` si inconnue ou impossible (les listes par emplacement peuvent compter un objet deux fois). */
export function extraItems(stats: ChampionStats | null, details: ChampionDetails | null): { id: number; share: number | null }[] {
  // Les listes par emplacement, tronquées, ne servent qu'avec un serveur qui ne donne pas le compte complet.
  const all = details?.completedItems ?? [];
  const seen = new Map<number, number>();
  for (const r of all.length > 0 ? all : (details?.itemSlots.flat() ?? [])) seen.set(r.value, (seen.get(r.value) ?? 0) + r.games);
  const taken = new Set([...(stats?.coreItems.value ?? []), stats?.boots?.value ?? 0]);
  const games = details?.games ?? 0;
  return [...seen]
    .filter(([id]) => !taken.has(id))
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => ({ id, share: games > 0 && n <= games ? n / games : null }));
}
