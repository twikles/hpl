import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { CurrentPick } from "../../generated/CurrentPick";
import type { LiveDetails } from "../../generated/LiveDetails";
import type { LiveGame } from "../../generated/LiveGame";
import { isTransient, useRetry } from "../../retry";
import { watchWindow } from "../../window-visible";

/** Actualisation automatique tant que l'écran est visible. */
export const REFRESH_MS = 30_000;

export type Load =
  | { status: "loading" }
  | { status: "none"; pick?: CurrentPick }
  | { status: "failed"; err: unknown }
  | { status: "ready"; game: LiveGame; stale?: boolean };

/** La partie en cours d'un joueur, relue tant que l'écran est visible, et les rangs de ses joueurs.
 * `mine` : le compte actif, pour qui le champion importé suffit avant la partie. */
export function useLiveGame(puuid: string | undefined, mine: boolean) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // Rang et maîtrise des dix joueurs, demandés à part : la partie s'affiche sans les attendre.
  const gameId = load.status === "ready" ? load.game.gameId : undefined;
  const [details, setDetails] = useState<LiveDetails | null>(null);
  useEffect(() => {
    if (!puuid || gameId === undefined) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = 3;
    const ask = () =>
      bridge
        .getLivePlayers(puuid)
        .then((read) => {
          if (!alive) return;
          setDetails(read);
          // Quota atteint : le reste un peu plus tard.
          if (read.partial && --left > 0) timer = setTimeout(ask, REFRESH_MS);
        })
        // Un ancien serveur ou une erreur : la partie reste, sans rang.
        .catch((err: unknown) => console.error("get_live_players", err));
    setDetails(null);
    ask();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, puuid, gameId]);

  // Lu par `refresh`, qui ne change pas avec lui.
  const own = useRef(true);
  own.current = mine;
  // Numéro de la requête en cours : une réponse plus ancienne que la dernière est ignorée.
  const seq = useRef(0);
  const refresh = useCallback(
    (who: string, quiet: boolean) => {
      const mine = ++seq.current;
      if (!quiet) setLoad({ status: "loading" });
      bridge
        .getLiveGame(who)
        .then((game) => {
          if (mine === seq.current) setLoad({ status: "ready", game });
        })
        .catch(async (err: unknown) => {
          if (mine !== seq.current) return;
          if (err === "not_found") {
            // La partie vient de commencer : le champion importé suffit à ses builds.
            const pick = own.current
              ? await bridge.getCurrentPick().catch((e: unknown) => {
                  console.error("get_current_pick", e);
                  return null;
                })
              : null;
            if (mine === seq.current) setLoad({ status: "none", pick: pick ?? undefined });
            return;
          }
          console.error("get_live_game", err);
          // Actualisation discrète qui échoue : la partie déjà affichée reste, avec une mention.
          setLoad((prev) => (quiet && prev.status === "ready" ? { ...prev, stale: true } : { status: "failed", err }));
        });
    },
    [bridge],
  );
  // Le même joueur relu : la partie affichée reste jusqu'à la réponse.
  const read = useRef<string>(undefined);
  useEffect(() => {
    if (!puuid) return;
    refresh(puuid, read.current === puuid);
    read.current = puuid;
    const view = watchWindow(bridge);
    const timer = setInterval(() => {
      if (view.shown()) refresh(puuid, true);
    }, REFRESH_MS);
    return () => {
      view.stop();
      clearInterval(timer);
      seq.current++;
    };
  }, [bridge, puuid, refresh]);

  // Panne passagère : redemandée toute seule, sans effacer l'erreur affichée.
  const [tick] = useRetry(load.status === "failed" ? (isTransient(load.err) ? "transient" : "done") : load.status === "loading" ? "pending" : "done");
  useEffect(() => {
    if (tick && puuid) refresh(puuid, true);
  }, [tick]);

  return { load, details, refresh };
}
