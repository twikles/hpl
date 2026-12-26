import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";

export interface Fetched<T> {
  /** `undefined` : en cours (ou rien demandé) ; `null` : pas de donnée. */
  data: T | null | undefined;
  /** Vrai quand la demande a échoué pour une autre raison que l'absence de donnée. */
  failed: boolean;
}

/** Une réponse par `key` ; `run` à `null` ne demande rien. Une réponse d'une autre clé est ignorée. */
export function useFetched<T>(run: (() => Promise<T>) | null, key: string): Fetched<T> {
  const bridge = useBridge();
  const [value, setValue] = useState<{ key: string; data: T | null; failed: boolean }>();
  useEffect(() => {
    if (!run) return;
    let alive = true;
    run()
      .then((data) => alive && setValue({ key, data, failed: false }))
      .catch((err: unknown) => {
        console.error("compare", err);
        if (alive) setValue({ key, data: null, failed: err !== "not_found" });
      });
    return () => {
      alive = false;
    };
    // `key` résume les entrées de `run`.
  }, [bridge, key, run === null]);
  return run && value?.key === key ? { data: value.data, failed: value.failed } : { data: undefined, failed: false };
}
