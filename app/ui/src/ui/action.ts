import { useCallback, useEffect, useRef, useState } from "react";

/** Une action à la fois : un second clic pendant la première est ignoré (verrou posé
 *  avant tout rendu), et `busy` sert à `aria-busy` sur le bouton. */
export function useAction<A extends unknown[]>(run: (...args: A) => Promise<unknown>): { run(...args: A): void; busy: boolean } {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const alive = useRef(true);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const start = useCallback((...args: A) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    void (async () => {
      try {
        await latest.current(...args);
      } catch (err) {
        console.error("action", err);
      } finally {
        locked.current = false;
        if (alive.current) setBusy(false);
      }
    })();
  }, []);
  return { run: start, busy };
}
