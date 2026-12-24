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

/** Une action à la fois par clé (un compte) : le double clic est ignoré, l'écriture
 *  d'une autre clé n'est pas perdue. */
export function useKeyedAction(): { run(key: string, run: () => Promise<unknown>): void; busy(key: string): boolean; any: boolean } {
  const locked = useRef(new Set<string>());
  const [keys, setKeys] = useState<readonly string[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback((key: string, work: () => Promise<unknown>) => {
    if (locked.current.has(key)) return;
    locked.current.add(key);
    setKeys([...locked.current]);
    void (async () => {
      try {
        await work();
      } catch (err) {
        console.error("action", err);
      } finally {
        locked.current.delete(key);
        if (alive.current) setKeys([...locked.current]);
      }
    })();
  }, []);
  return { run, busy: (key) => keys.includes(key), any: keys.length > 0 };
}
