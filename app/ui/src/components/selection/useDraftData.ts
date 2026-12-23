import { useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { Bracket } from "../../generated/Bracket";
import type { Draft } from "../../generated/Draft";
import type { DraftPick } from "../../generated/DraftPick";
import type { TierEntry } from "../../generated/TierEntry";
import type { Tier } from "../../generated/Tier";
import { isTransient, useRetry } from "../../retry";
import { championAxes, entryOf, type Axes } from "./estimate";

/** Tier list du moment et profils des champions choisis, pour les cartes et le radar. */
export function useDraftData(draft: Draft | null, tier: Bracket | null, max: Tier | null) {
  const bridge = useBridge();
  // `null` tant que la réponse n'est pas là (squelettes sur les cartes).
  const [entries, setEntries] = useState<TierEntry[] | null>(null);
  const [axes, setAxes] = useState<Record<string, Axes | null>>({});
  // Une demande par champion et par tranche, même si la sélection change souvent.
  const asked = useRef(new Set<string>());
  const active = draft !== null;
  // Demandes à refaire : la tier list, et les profils restés sans réponse.
  const [listFailed, setListFailed] = useState(false);
  const failed = useRef(new Set<string>());
  const [failures, setFailures] = useState(0);
  const [tick] = useRetry(listFailed || failures > 0 ? "transient" : entries === null ? "pending" : "done");

  useEffect(() => {
    for (const key of failed.current) asked.current.delete(key);
    failed.current.clear();
    setFailures(0);
  }, [tick]);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    bridge
      .getTierlist(null, tier, max, null)
      .then((d) => {
        if (!alive) return;
        setListFailed(false);
        setEntries(d.entries);
      })
      // Sans tier list (serveur absent) : cartes sans lettre, ni estimation.
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (!alive) return;
        setListFailed(isTransient(err));
        setEntries([]);
      });
    return () => {
      alive = false;
    };
  }, [bridge, active, tier, max, tick]);

  const roleOf = (pick: DraftPick) => (pick.hovering ? undefined : entryOf(pick, entries ?? [])?.role);
  const keyOf = (pick: DraftPick) => {
    const role = roleOf(pick);
    return role ? `${pick.championId}:${role}:${tier}:${max}` : null;
  };

  useEffect(() => {
    for (const pick of draft ? [...draft.allies, ...draft.enemies] : []) {
      const key = keyOf(pick);
      const role = roleOf(pick);
      if (!key || !role || asked.current.has(key)) continue;
      asked.current.add(key);
      Promise.all([
        bridge.getChampionDetails(pick.championId, role, tier, max),
        bridge.getChampionAverages(pick.championId, role, tier, max),
      ])
        .then(([details, averages]) => setAxes((a) => ({ ...a, [key]: championAxes(details, averages) })))
        .catch((err: unknown) => {
          console.error("draft_profile", err);
          if (!isTransient(err)) return;
          failed.current.add(key);
          setFailures((n) => n + 1);
        });
    }
  });

  const axesOf = (pick: DraftPick) => {
    const key = keyOf(pick);
    return key ? (axes[key] ?? null) : null;
  };
  return { entries: entries ?? [], loading: active && entries === null, axesOf };
}
