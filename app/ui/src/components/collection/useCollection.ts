import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { CollectionView } from "../../generated/CollectionView";

/** Juste après sa connexion, le client n'a pas encore chargé l'inventaire. */
const RETRY_MS = 10_000;
const RETRIES = 3;

/**
 * Lit la collection à l'ouverture de l'écran, puis quand le client s'ouvre ou se ferme.
 * `clientOpen` : `null` tant que l'état du cœur est inconnu (rien n'est demandé).
 */
export function useCollection(clientOpen: boolean | null) {
  const bridge = useBridge();
  const [view, setView] = useState<CollectionView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const retries = useRef(0);

  useEffect(() => {
    if (clientOpen === null) return;
    let alive = true;
    setBusy(true);
    bridge
      .getCollection()
      .then((v) => {
        if (!alive) return;
        setView(v);
        setFailed(false);
        setBusy(false);
      })
      .catch((err: unknown) => {
        console.error("get_collection", err);
        if (!alive) return;
        setFailed(true);
        setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [bridge, clientOpen, nonce]);

  useEffect(() => {
    if (view?.issue !== "readFailed" || !clientOpen) {
      retries.current = 0;
      return;
    }
    if (busy || retries.current >= RETRIES) return;
    const timer = setTimeout(() => {
      retries.current += 1;
      setNonce((n) => n + 1);
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [view, clientOpen, busy]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { view, failed, busy, reload };
}
