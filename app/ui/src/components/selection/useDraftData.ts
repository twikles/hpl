import { useCallback, useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { Bracket } from "../../generated/Bracket";
import type { Draft } from "../../generated/Draft";
import type { TierEntry } from "../../generated/TierEntry";
import type { Tier } from "../../generated/Tier";
import { isTransient, useRetry } from "../../retry";

/** Tier list du moment, pour les cartes et les équipes. */
export function useDraftData(draft: Draft | null, tier: Bracket | null, max: Tier | null) {
  const bridge = useBridge();
  // `null` tant que la réponse n'est pas là (squelettes sur les cartes).
  const [fetched, setFetched] = useState<TierEntry[] | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const active = draft !== null;
  const [tick, again] = useRetry(listError !== null && isTransient(listError) ? "transient" : fetched === null ? "pending" : "done");
  // La liste gardée sur la machine s'affiche tout de suite, le serveur la remplace.
  const entries = fetched ?? (active ? (bridge.peek?.("getTierlist", null, tier, max, null)?.entries ?? null) : null);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    bridge
      .getTierlist(null, tier, max, null)
      .then((d) => {
        if (!alive) return;
        setListError(null);
        setFetched(d.entries);
      })
      // Sans tier list (serveur absent) : cartes sans lettre, ni estimation, et
      // l'erreur est dite à la place de la liste, jamais « pas assez de parties ».
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (!alive) return;
        setListError(err);
      });
    return () => {
      alive = false;
    };
  }, [bridge, active, tier, max, tick]);

  return {
    entries: entries ?? [],
    loading: active && entries === null && listError === null,
    /** Ce qui empêche d'avoir une liste à montrer ; `null` sinon. */
    error: entries === null ? listError : null,
    retry: useCallback(() => again(), [again]),
  };
}
