import { useLayoutEffect, useRef, type RefObject } from "react";

const moving = () => document.documentElement.dataset.motion === "full";
const CURVE = "cubic-bezier(0.16, 1, 0.3, 1)";

/** Place du trait qui vient de partir ; effacée si aucun autre ne prend la suite dans le même rendu. */
const left = new Map<string, DOMRect>();

/** Trait de l'onglet choisi : il glisse depuis l'onglet précédent du même groupe. */
export function SlideMark({ group, className }: { group: string; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const from = left.get(group);
    if (el && from && moving()) {
      const to = el.getBoundingClientRect();
      if (to.width > 0) el.animate?.([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scaleX(${from.width / to.width})` }, { transform: "none" }], { duration: 320, easing: CURVE });
    }
    return () => {
      if (!el || !moving()) return;
      left.set(group, el.getBoundingClientRect());
      queueMicrotask(() => left.delete(group));
    };
  }, [group]);
  return <i ref={ref} className={className} style={{ transformOrigin: "0 50%" }} />;
}

/** Les cases d'une grille glissent vers leur nouvelle place quand l'ordre change ; rien n'est mesuré sinon. */
export function useReorder(box: RefObject<HTMLElement | null>, selector: string, order: string) {
  const places = useRef(new Map<Element, [number, number]>());
  useLayoutEffect(() => {
    if (!moving()) return places.current.clear();
    const next = new Map<Element, [number, number]>();
    for (const el of box.current?.querySelectorAll<HTMLElement>(selector) ?? []) next.set(el, [el.offsetLeft, el.offsetTop]);
    for (const [el, [x, y]] of next) {
      const was = places.current.get(el);
      if (was && (was[0] !== x || was[1] !== y)) el.animate?.([{ transform: `translate(${was[0] - x}px, ${was[1] - y}px)` }, { transform: "none" }], { duration: 380, easing: CURVE });
    }
    places.current = next;
  }, [box, selector, order]);
}
