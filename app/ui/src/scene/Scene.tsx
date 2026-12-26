import { useEffect, useRef, useState } from "react";
import { applyHue, hueOf, useSceneSpec } from "./store";

interface Layer {
  url: string;
  ready: boolean;
  /** Sans en-têtes CORS, l'image s'affiche mais sa couleur ne se lit pas. */
  plain?: boolean;
}

/** Fond de toute la fenêtre : l'illustration du champion, en fondu d'une image à l'autre. */
export default function Scene() {
  const { url, side } = useSceneSpec();
  const [layers, setLayers] = useState<Layer[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!url) return;
    setLayers((ls) => (ls.at(-1)?.url === url ? ls : [...ls.filter((l) => l.url !== url).slice(-1), { url, ready: false }]));
  }, [url]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onLoad = (l: Layer, img: HTMLImageElement) => {
    setLayers((ls) => ls.map((x) => (x.url === l.url ? { ...x, ready: true } : x)));
    const hue = l.plain ? null : hueOf(img);
    if (hue) applyHue(hue);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLayers((ls) => ls.slice(Math.max(0, ls.findIndex((x) => x.url === l.url)))), 1000);
  };

  return (
    <div className={`scene ${side}`} aria-hidden="true">
      {layers.map((l) => (
        <img
          key={`${l.url}${l.plain ? ":plain" : ""}`}
          src={l.url}
          crossOrigin={l.plain ? undefined : "anonymous"}
          alt=""
          draggable={false}
          className={l.ready ? "on" : undefined}
          onLoad={(e) => onLoad(l, e.currentTarget)}
          onError={() => setLayers((ls) => (l.plain ? ls.filter((x) => x.url !== l.url) : ls.map((x) => (x.url === l.url ? { ...x, plain: true } : x))))}
        />
      ))}
    </div>
  );
}
