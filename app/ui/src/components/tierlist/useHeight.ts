import { useLayoutEffect, useState } from "react";

/** Hauteur réelle d'un élément, suivie quand il change de taille. */
export default function useHeight<E extends HTMLElement>() {
  const [el, ref] = useState<E | null>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => setHeight(el.offsetHeight);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [ref, height] as const;
}
