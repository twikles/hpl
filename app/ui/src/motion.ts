// Petits outils d'animation, sans bibliothèque : préférence « réduire les
// animations » et compteur animé.
import { useEffect, useRef, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Vrai si l'utilisateur demande moins d'animations. Sans `matchMedia`
 * (environnement inconnu), on reste prudent : pas d'animation.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia(QUERY).matches;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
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

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Valeur qui glisse vers `target` (0 au premier affichage, puis depuis la
 * valeur précédente). Renvoie directement `target` si les animations sont
 * réduites.
 */
export function useCountUp(target: number, durationMs = 700): number {
  const reduced = useReducedMotion();
  const from = useRef(0);
  const [value, setValue] = useState(() => (reduced ? target : 0));

  useEffect(() => {
    if (reduced) {
      from.current = target;
      setValue(target);
      return;
    }
    const start = from.current;
    if (start === target) {
      setValue(target);
      return;
    }
    let t0: number | null = null;
    let raf = requestAnimationFrame(function tick(now) {
      t0 ??= now;
      const t = Math.min(1, (now - t0) / durationMs);
      const v = t >= 1 ? target : start + (target - start) * easeOutCubic(t);
      from.current = v;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [target, reduced, durationMs]);

  return reduced ? target : value;
}
