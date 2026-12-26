// La scène : une seule grande image derrière toute la fenêtre. Chaque écran dit
// quel champion elle montre et de quel côté ; l'image donne sa teinte à l'interface.
import { useEffect, useSyncExternalStore } from "react";

/** wide : à droite, large. right : tiers droit. center : plein centre. veil : à peine visible. */
export type SceneSide = "wide" | "right" | "center" | "veil";
export interface SceneSpec {
  url: string | null;
  side: SceneSide;
}

let spec: SceneSpec = { url: null, side: "veil" };
const listeners = new Set<() => void>();

export function setScene(next: Partial<SceneSpec>) {
  const merged = { ...spec, ...next };
  if (merged.url === spec.url && merged.side === spec.side) return;
  spec = merged;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useSceneSpec = () => useSyncExternalStore(subscribe, () => spec);

/** Pose l'image d'un écran ; `delay` évite de changer d'image en survolant une liste. */
export function useScene(url: string | null, side: SceneSide, delay = 0) {
  useEffect(() => {
    // Le cadrage change tout de suite : en arrivant sur l'écran, l'ancienne image s'y place.
    setScene({ side });
  }, [side]);
  useEffect(() => {
    if (!url) return;
    if (delay === 0) return setScene({ url });
    const timer = setTimeout(() => setScene({ url }), delay);
    return () => clearTimeout(timer);
  }, [url, delay]);
}

/** Teinte dominante (angle OKLCH) et part de couleur d'une image déjà chargée ; `null` si illisible. */
export function hueOf(img: HTMLImageElement): { h: number; c: number } | null {
  const w = 32;
  const h = 18;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const lin = (v: number) => (v / 255) ** 2.2;
    // Douze secteurs : la couleur la plus présente l'emporte, sans moyenne boueuse.
    const bins = Array.from({ length: 12 }, () => ({ a: 0, b: 0, n: 0 }));
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [lin(data[i]!), lin(data[i + 1]!), lin(data[i + 2]!)];
      const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b);
      const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
      const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
      const light = 0.2105 * l + 0.7936 * m - 0.0041 * s;
      const a = 1.978 * l - 2.4286 * m + 0.4506 * s;
      const bb = 0.0259 * l + 0.7828 * m - 0.8087 * s;
      const chroma = Math.hypot(a, bb);
      if (light < 0.2 || light > 0.95 || chroma < 0.03) continue;
      const bin = bins[Math.floor((((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360) / 30) % 12]!;
      bin.a += a * chroma;
      bin.b += bb * chroma;
      bin.n += chroma;
    }
    const best = bins.reduce((x, y) => (y.n > x.n ? y : x));
    if (best.n === 0) return NEUTRAL;
    const total = bins.reduce((n, x) => n + x.n, 0);
    return { h: ((Math.atan2(best.b, best.a) * 180) / Math.PI + 360) % 360, c: Math.min(1, total / 30) };
  } catch {
    return null;
  }
}

type Tint = { h: number; c: number };
const HUES = "hpl.hues";
/** Teintes déjà lues, par image : relire une illustration oblige à la décoder en entier. */
let hues: Record<string, [number, number]> | null = null;
export function tintOf(url: string, img: HTMLImageElement): Tint | null {
  if (!hues) {
    try {
      hues = JSON.parse(localStorage.getItem(HUES) ?? "{}") as Record<string, [number, number]>;
    } catch {
      hues = {};
    }
  }
  const known = hues[url];
  if (known) return { h: known[0], c: known[1] };
  const read = hueOf(img);
  if (!read) return null;
  hues[url] = [Math.round(read.h), Math.round(read.c * 100) / 100];
  try {
    localStorage.setItem(HUES, JSON.stringify(hues));
  } catch {
    // Stockage indisponible : la teinte sera relue au prochain lancement.
  }
  return read;
}

/** Le violet de HPL, sans image pour donner sa teinte. */
export const NEUTRAL: Tint = { h: 260, c: 0.2 };
let shown = 260;
/** Teinte de toute l'interface : on tourne par le plus court chemin. */
export function applyHue({ h, c }: { h: number; c: number }) {
  shown += ((((h - shown) % 360) + 540) % 360) - 180;
  const root = document.documentElement.style;
  const next = { "--hue": String(Math.round(shown)), "--chr": c.toFixed(2) };
  // Toute la fenêtre dépend de ces deux valeurs : inchangées, on n'y touche pas.
  for (const [name, value] of Object.entries(next)) if (root.getPropertyValue(name) !== value) root.setProperty(name, value);
}
