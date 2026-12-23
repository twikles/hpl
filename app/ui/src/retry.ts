// Lectures du serveur : une panne passagère est redemandée toute seule, de plus
// en plus espacée. Un refus (clé, rien à montrer) ne l'est pas.
import { useCallback, useEffect, useRef, useState } from "react";

const DELAYS = [5_000, 15_000, 30_000, 60_000];

export const isTransient = (err: unknown) => err === "unreachable" || err === "timeout" || err === "rate_limited";

/** `pending` : en cours ; `transient` : à redemander ; `done` : réponse reçue ou refus. */
export type RetryState = "pending" | "transient" | "done";

/** Compteur à mettre dans les dépendances de la lecture, et « Réessayer » immédiat. */
export function useRetry(state: RetryState): [number, () => void] {
  const [tick, setTick] = useState(0);
  const attempts = useRef(0);
  useEffect(() => {
    if (state === "done") attempts.current = 0;
    if (state !== "transient") return;
    const timer = setTimeout(() => {
      attempts.current += 1;
      setTick((n) => n + 1);
    }, DELAYS[Math.min(attempts.current, DELAYS.length - 1)]);
    return () => clearTimeout(timer);
  }, [state, tick]);
  return [tick, useCallback(() => setTick((n) => n + 1), [])];
}
