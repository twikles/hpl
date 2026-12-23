import { useEffect, useState } from "react";
import type { Bridge } from "../../bridge";
import type { LiveTags } from "../../generated/LiveTags";

const RETRY_MS = 20_000;
/** Le remplissage en fond prend quelques minutes. */
const RETRIES = 12;

/** Étiquettes pendant le chargement : redemandées tant que le serveur remplit des historiques. */
export function useLiveTags(bridge: Bridge, puuid: string, gameId: number | undefined): LiveTags | null {
  const [tags, setTags] = useState<LiveTags | null>(null);
  useEffect(() => {
    if (!puuid || gameId === undefined) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const again = () => {
      if (tries++ < RETRIES) timer = setTimeout(load, RETRY_MS);
    };
    const load = () => {
      bridge.getLiveTags(puuid).then(
        (found) => {
          if (!alive) return;
          setTags(found);
          if (found.partial) again();
        },
        (err: unknown) => {
          // Serveur trop ancien : l'écran reste sans étiquettes.
          if (alive && err !== "not_found") again();
        },
      );
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, puuid, gameId]);
  return tags?.gameId === gameId ? tags : null;
}
