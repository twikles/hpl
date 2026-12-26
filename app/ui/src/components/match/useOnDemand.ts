import { useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";

export interface OnDemand<T> {
  /** Dernière réponse reçue, gardée pendant un nouvel essai. */
  data: T | null;
  error: unknown;
  loading: boolean;
  retry(): void;
}

/**
 * Demande une seule fois, à partir du moment où `wanted` est vrai, et garde la
 * réponse tant que le composant vit. `delayMs` : un écran refermé avant ne
 * demande rien.
 */
export function useOnDemand<T>(wanted: boolean, load: () => Promise<T>, delayMs = 0): OnDemand<T> {
  const bridge = useBridge();
  const [asked, setAsked] = useState(wanted);
  if (wanted && !asked) setAsked(true);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!asked) return;
    let dropped = false;
    setState((s) => ({ ...s, error: null, loading: true }));
    const timer = setTimeout(() => {
      latest.current().then(
        (data) => !dropped && setState({ data, error: null, loading: false }),
        (error: unknown) => !dropped && setState((s) => ({ ...s, error, loading: false })),
      );
    }, delayMs);
    return () => {
      dropped = true;
      clearTimeout(timer);
    };
  }, [bridge, asked, attempt, delayMs]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
