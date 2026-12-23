// Niveau d'animation de l'app, écrit sur <html data-motion="…"> : les styles
// font le reste.
//   full    : toutes les animations ;
//   reduced : Windows ou le réglage les coupe (fondus courts seulement) ;
//   paused  : fenêtre cachée ou partie en cours, plus rien ne bouge.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Bridge } from "./bridge";

const QUERY = "(prefers-reduced-motion: reduce)";

export type MotionLevel = "full" | "reduced" | "paused";

/** Sans `matchMedia` (environnement inconnu), on reste prudent : pas d'animation. */
function systemReduced(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia(QUERY).matches;
}

function useSystemReduced(): boolean {
  const [reduced, setReduced] = useState(systemReduced);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(QUERY);
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

// Réglage « Animations » : lu au démarrage, changé depuis les Réglages.
let enabled = true;
const listeners = new Set<() => void>();
export function setAnimationsEnabled(value: boolean) {
  if (value === enabled) return;
  enabled = value;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useMotionLevel(bridge: Bridge, inGame: boolean): void {
  const system = useSystemReduced();
  const setting = useSyncExternalStore(subscribe, () => enabled);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setAnimationsEnabled(s.animations !== false))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    let heard = false;
    let shell = true;
    const update = () => alive && setHidden(!shell || document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    // La coque cache la fenêtre sans changer `visibilityState` : elle prévient.
    const stop = bridge.onWindowVisible((v) => {
      heard = true;
      shell = v;
      update();
    });
    bridge
      .isWindowVisible()
      .then((v) => {
        if (heard) return;
        shell = v;
        update();
      })
      .catch((err: unknown) => console.error("is_window_visible", err));
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", update);
    };
  }, [bridge]);

  const level: MotionLevel = hidden || inGame ? "paused" : system || !setting ? "reduced" : "full";
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = level;
  }, [level]);
}

/**
 * Fondu de 150 ms quand `key` change (filtre, rôle, build). Jamais au premier
 * affichage. `selector` : n'animer que cette partie du bloc référencé.
 */
export function useFadeOnChange<E extends HTMLElement>(key: string, selector?: string) {
  const ref = useRef<E>(null);
  const seen = useRef(key);
  useLayoutEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    if (document.documentElement.dataset.motion === "paused") return;
    const target = selector ? ref.current?.querySelector<HTMLElement>(selector) : ref.current;
    target?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
  }, [key, selector]);
  return ref;
}
