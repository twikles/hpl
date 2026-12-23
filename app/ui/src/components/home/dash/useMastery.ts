import { useEffect, useState } from "react";
import { useBridge } from "../../../bridge";
import type { ChampionMastery } from "../../../generated/ChampionMastery";

/**
 * Maîtrise du joueur affiché, lue dans le client League (aucun appel Riot).
 * Le client ne connaît que son propre compte : rien pour un autre.
 */
export function useClientMastery(gameName: string, tagLine: string, enabled: boolean): ReadonlyMap<number, ChampionMastery> | null {
  const bridge = useBridge();
  const [found, setFound] = useState<{ id: string; map: Map<number, ChampionMastery> } | null>(null);
  const id = `${gameName}#${tagLine}`.toLowerCase();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    Promise.all([bridge.getMyRiotId(), bridge.getChampionMastery()])
      .then(([me, list]) => {
        const mine = me?.source === "client" && `${me.riotId.gameName}#${me.riotId.tagLine}`.toLowerCase() === id;
        if (alive) setFound(mine && list.length ? { id, map: new Map(list.map((m) => [m.championId, m])) } : null);
      })
      .catch((err: unknown) => console.error("get_champion_mastery", err));
    return () => {
      alive = false;
    };
  }, [bridge, id, enabled]);
  return enabled && found?.id === id ? found.map : null;
}
