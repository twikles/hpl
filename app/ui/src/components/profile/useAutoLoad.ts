import { useEffect, useState } from "react";

/**
 * Appelle `onMore` quand la fin de la liste arrive à l'écran, tant que `auto`.
 * Renvoie le `ref` à poser sous la dernière ligne. La liste n'a pas de
 * défilement à elle : la fenêtre sert de repère.
 */
export default function useAutoLoad(auto: boolean, onMore: () => void) {
  const [target, ref] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!auto || !target || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onMore());
    watch.observe(target);
    return () => watch.disconnect();
  }, [auto, target, onMore]);
  return ref;
}
