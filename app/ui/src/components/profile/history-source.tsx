import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { HistoryPage } from "../../generated/HistoryPage";

/** Première page de l'historique (toutes files) d'un joueur. */
export interface HistorySource {
  puuid: string;
  status: "loading" | "failed" | "ready";
  page: HistoryPage | null;
  reload(): void;
}

const Ctx = createContext<HistorySource | null>(null);

function useFetch(puuid: string, enabled: boolean): HistorySource {
  const bridge = useBridge();
  const [nonce, setNonce] = useState(0);
  // Fin de partie : relue sans repasser par l'attente.
  const played = useAccounts()?.played ?? 0;
  const [state, setState] = useState<{ puuid: string; nonce: number; status: "failed" | "ready"; page: HistoryPage | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    bridge
      .getHistory(puuid, 0, null)
      .then((page) => alive && setState({ puuid, nonce, status: "ready", page }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        if (!alive) return;
        // Relecture ratée : les parties déjà montrées restent.
        setState((prev) =>
          prev?.puuid === puuid && prev.nonce === nonce && prev.status === "ready" ? prev : { puuid, nonce, status: "failed", page: null },
        );
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, enabled, nonce, played]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const fresh = state !== null && state.puuid === puuid && state.nonce === nonce;
  return { puuid, status: fresh ? state.status : "loading", page: fresh ? state.page : null, reload };
}

/** Une seule requête de la première page pour tout ce qui est sous le fournisseur (profil de l'Accueil). */
export function HistoryProvider({ puuid, children }: { puuid: string; children: ReactNode }) {
  const src = useFetch(puuid, true);
  return <Ctx.Provider value={src}>{children}</Ctx.Provider>;
}

/** Partagée si un fournisseur du même joueur existe ; sinon l'écran fait sa propre requête. */
export function useHistory(puuid: string): HistorySource {
  const shared = useContext(Ctx);
  const usable = shared !== null && shared.puuid === puuid;
  const own = useFetch(puuid, !usable);
  return usable ? shared : own;
}
