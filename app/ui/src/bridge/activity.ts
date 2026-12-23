import type { Bridge } from "./index";

export interface Activity {
  /** Le même pont, qui compte les appels en attente. */
  bridge: Bridge;
  pending(): number;
  subscribe(listener: () => void): () => void;
}

/** Faits en coulisse : la barre de chargement ne s'allume pas pour eux. */
const QUIET: PropertyKey[] = ["checkServer", "reportUiError", "hasLastCrash"];

/** Les abonnements (`on…`) rendent une fonction, pas une promesse : ils ne comptent pas. */
export function trackBridge(base: Bridge): Activity {
  let waiting = 0;
  const listeners = new Set<() => void>();
  const change = (by: number) => {
    waiting += by;
    listeners.forEach((l) => l());
  };
  const wrapped = new Map<PropertyKey, unknown>();
  const bridge = new Proxy(base, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== "function" || QUIET.includes(prop)) return typeof value === "function" ? value.bind(target) : value;
      let call = wrapped.get(prop);
      if (!call) {
        // Relu à chaque appel : un test peut remplacer la méthode.
        call = (...args: unknown[]) => {
          const out: unknown = (Reflect.get(target, prop) as (...a: unknown[]) => unknown).apply(target, args);
          if (out instanceof Promise) {
            change(1);
            const end = () => change(-1);
            void out.then(end, end);
          }
          return out;
        };
        wrapped.set(prop, call);
      }
      return call;
    },
  });
  return {
    bridge,
    pending: () => waiting,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
