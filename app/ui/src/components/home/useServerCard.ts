import { useEffect, useState } from "react";
import { isTransient } from "../../retry";

export type CardLoad<T> = { status: "loading" } | { status: "failed" } | { status: "absent" } | { status: "ready"; data: T };

/**
 * Charge une carte indépendante. `not_found` = serveur trop ancien pour cette API : la carte
 * disparaît (`absent`) au lieu d'afficher une erreur.
 */
export function useServerCard<T>(load: () => Promise<T>, peek?: () => T | undefined): { state: CardLoad<T>; retry(): void } {
  const first = (): CardLoad<T> => {
    const kept = peek?.();
    return kept === undefined ? { status: "loading" } : { status: "ready", data: kept };
  };
  const [state, setState] = useState<CardLoad<T>>(first);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    const shown = first();
    setState(shown);
    load()
      .then((data) => alive && setState({ status: "ready", data }))
      .catch((err: unknown) => {
        if (!alive) return;
        if (err === "not_found") setState({ status: "absent" });
        else {
          console.error("carte de l'accueil", err);
          if (!(shown.status === "ready" && isTransient(err))) setState({ status: "failed" });
        }
      });
    return () => {
      alive = false;
    };
    // `load` change à chaque rendu : seuls le pont et « réessayer » relancent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);
  return { state, retry: () => setNonce((n) => n + 1) };
}
