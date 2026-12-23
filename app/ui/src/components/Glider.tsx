import { useLayoutEffect, useRef } from "react";

const ACTIVE = '[aria-pressed="true"], [aria-selected="true"], [aria-current="page"]';

/**
 * Repère de l'élément actif d'un menu ou d'un groupe de segments : il glisse
 * de l'un à l'autre (`transform` seulement). À poser dans le conteneur.
 */
export default function Glider({ vertical = false }: { vertical?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const mark = ref.current;
    const box = mark?.parentElement;
    if (!mark || !box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>(ACTIVE);
      mark.style.opacity = on ? "1" : "0";
      if (!on) return;
      const a = on.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const x = a.left - b.left - box.clientLeft + box.scrollLeft;
      const y = a.top - b.top - box.clientTop + box.scrollTop;
      mark.style.transform = vertical ? `translate(0, ${y}px) scaleY(${a.height})` : `translate(${x}px, ${y + a.height - 2}px) scaleX(${a.width})`;
    };
    place();
    // Le premier placement ne glisse pas depuis le coin.
    const ready = requestAnimationFrame(() => mark.classList.add("ready"));
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(box);
    return () => {
      cancelAnimationFrame(ready);
      observer?.disconnect();
    };
  });
  return <span ref={ref} className={vertical ? "glider vertical" : "glider"} aria-hidden="true" />;
}
