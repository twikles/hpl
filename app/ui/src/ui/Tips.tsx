import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DIALOG_KEYS } from "./keys";

const DELAY_MS = 300;
const GAP = 8;
const EDGE = 4;

/** À étaler sur l'élément à expliquer. */
export const tip = (text: string | null | undefined): { "data-tip"?: string } => (text ? { "data-tip": text } : {});

const paused = () => document.documentElement.dataset.motion === "paused";
const anchorOf = (node: EventTarget | null) => (node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null);

/** L'unique couche d'info-bulles : un seul jeu d'écouteurs pour tout ce qui porte `data-tip`.
 *  Elle reste en partie, comme les `title` natifs qu'elle remplace (sans animation). */
export default function Tips() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();
  // Élément visé, que la bulle soit déjà là ou encore en attente.
  const aimed = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let keyboard = false;
    const hide = () => {
      clearTimeout(timer);
      aimed.current = null;
      setAnchor(null);
    };
    const show = (el: HTMLElement) => {
      if (el.isConnected) setAnchor(el);
    };
    const over = (e: Event) => {
      const el = anchorOf(e.target);
      if (el === aimed.current) return;
      hide();
      if (!el) return;
      aimed.current = el;
      timer = setTimeout(() => show(el), DELAY_MS);
    };
    const out = (e: PointerEvent) => {
      if (!e.relatedTarget) hide();
    };
    const down = (e: Event) => {
      keyboard = false;
      hide();
      // Le même élément reste visé : un clic ne fait pas revenir la bulle.
      aimed.current = anchorOf(e.target);
    };
    const focus = (e: Event) => {
      const el = anchorOf(e.target);
      if (!keyboard || !el) return;
      hide();
      aimed.current = el;
      show(el);
    };
    const blur = (e: Event) => {
      if (anchorOf(e.target) === aimed.current) hide();
    };
    const key = (e: KeyboardEvent) => {
      keyboard = true;
      if (DIALOG_KEYS[e.key] === "close") hide();
    };
    const listeners = [
      ["pointerover", over],
      ["pointerout", out],
      ["pointerdown", down],
      ["focusin", focus],
      ["focusout", blur],
      ["keydown", key],
    ] as const;
    for (const [name, listener] of listeners) document.addEventListener(name, listener as EventListener, true);
    window.addEventListener("scroll", hide, true);
    const observer = new MutationObserver(() => {
      if (paused()) hide();
    });
    observer.observe(document.documentElement, { attributeFilter: ["data-motion"] });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("scroll", hide, true);
      for (const [name, listener] of listeners) document.removeEventListener(name, listener as EventListener, true);
    };
  }, []);

  useLayoutEffect(() => {
    const box = bubble.current;
    if (!anchor || !box) return;
    const at = anchor.getBoundingClientRect();
    const size = box.getBoundingClientRect();
    const above = at.top - GAP - size.height;
    const side = above < EDGE ? "bottom" : "top";
    const left = Math.max(EDGE, Math.min(at.left + at.width / 2 - size.width / 2, window.innerWidth - size.width - EDGE));
    box.dataset.side = side;
    box.style.top = `${side === "top" ? above : at.bottom + GAP}px`;
    box.style.left = `${left}px`;
    // Le texte ne décrit l'élément que s'il dit plus que son nom.
    const before = anchor.getAttribute("aria-describedby");
    const name = (anchor.getAttribute("aria-label") ?? anchor.textContent ?? "").trim();
    const describes = anchor.dataset.tip !== name;
    if (describes) anchor.setAttribute("aria-describedby", before ? `${before} ${id}` : id);
    // L'élément peut disparaître sous la souris (liste rafraîchie).
    const gone = new MutationObserver(() => {
      if (!anchor.isConnected) setAnchor(null);
    });
    gone.observe(document.body, { childList: true, subtree: true });
    return () => {
      gone.disconnect();
      if (!describes) return;
      if (before) anchor.setAttribute("aria-describedby", before);
      else anchor.removeAttribute("aria-describedby");
    };
  }, [anchor, id]);

  if (!anchor) return null;
  return createPortal(
    <div className="ui-tip" role="tooltip" id={id} ref={bubble}>
      {anchor.dataset.tip}
    </div>,
    document.body,
  );
}
