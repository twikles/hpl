import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { isTransient } from "../../retry";

export type ModeLoad<T> = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: T };

/** Une réponse ARAM ou Flex. `key` désigne la demande : la réponse d'une autre n'est jamais rendue. */
export function useMode<T>(key: string, run: () => Promise<T>, peek: () => T | undefined): [ModeLoad<T>, () => void] {
  const bridge = useBridge();
  const [value, setValue] = useState<{ key: string; load: ModeLoad<T> }>();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    const kept = peek();
    const set = (load: ModeLoad<T>) => alive && setValue({ key, load });
    if (kept) set({ status: "ready", data: kept });
    // Relecture de la même demande : la réponse affichée reste.
    else setValue((prev) => (prev?.key === key && prev.load.status === "ready" ? prev : { key, load: { status: "loading" } }));
    run()
      .then((data) => set({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error(key, err);
        if (!(kept && isTransient(err))) set({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
    // `key` résume les entrées de `run`.
  }, [bridge, key, nonce]);
  return [value?.key === key ? value.load : { status: "loading" }, () => setNonce((n) => n + 1)];
}
