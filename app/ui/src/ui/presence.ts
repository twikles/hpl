import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Durée de sortie : la valeur de --d-close (theme.css). */
const CLOSE_MS = 150;

const animated = () => document.documentElement.dataset.motion === "full";

/** Garde un contenu le temps de sa sortie. `null` ou `false` = fermé ; la dernière valeur
 *  ouverte reste dans `shown` tant que `closing`. Sans animations (réduites, en partie),
 *  le contenu part tout de suite. */
export function usePresence<T>(value: T | null | false): { shown: T | null; closing: boolean } {
  const open = value !== null && value !== false;
  const last = useRef<T | null>(null);
  if (open) last.current = value;
  const [, setGone] = useState(0);
  useEffect(() => {
    if (open || last.current === null) return;
    const drop = () => {
      last.current = null;
      setGone((n) => n + 1);
    };
    if (!animated()) {
      last.current = null;
      return;
    }
    const timer = setTimeout(drop, CLOSE_MS);
    // Une partie qui commence pendant la sortie ne la laisse pas finir.
    const observer = new MutationObserver(() => {
      if (!animated()) drop();
    });
    observer.observe(document.documentElement, { attributeFilter: ["data-motion"] });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [open]);
  if (open) return { shown: value, closing: false };
  const shown = animated() ? last.current : null;
  return { shown, closing: shown !== null };
}

/** À étaler sur l'élément qui sort : ni clic, ni clavier, ni lecteur d'écran. */
export const leaving = (closing: boolean) => (closing ? { inert: true } : {});

const subscribe = (change: () => void) => {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributeFilter: ["data-motion"] });
  return () => observer.disconnect();
};

/** Vrai en partie (ou fenêtre cachée) : ni mouvement ni minuteur d'affichage. */
export const useMotionPaused = () => useSyncExternalStore(subscribe, () => document.documentElement.dataset.motion === "paused");

export { CLOSE_MS, animated };
