import { useEffect, useRef, useState } from "react";
import { useLite } from "../motion";
import { applyHue, NEUTRAL, tintOf, useSceneSpec, type hueOf } from "./store";

interface Layer {
  url: string;
  ready: boolean;
  /** Sans en-têtes CORS, l'image s'affiche mais sa couleur ne se lit pas. */
  plain?: boolean;
  /** Sa teinte, gardée pour quand on y revient. */
  hue?: ReturnType<typeof hueOf>;
}

/** Fond de toute la fenêtre : l'illustration du champion, en fondu d'une image à l'autre. */
export default function Scene() {
  const spec = useSceneSpec();
  const lite = useLite();
  // Mode léger : l'image reste là où elle est le sujet, pas derrière les listes ; la teinte ne bouge plus.
  const { side } = spec;
  const url = lite && side !== "wide" && side !== "center" ? null : spec.url;
  const [layers, setLayers] = useState<Layer[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // L'image demandée en dernier : elle seule donne sa teinte.
  const wanted = useRef(url);
  const show = (at: string, hue: Layer["hue"]) => {
    if (hue && !lite) applyHue(hue);
    clearTimeout(timer.current);
    // Le fondu fini, les images du dessous s'en vont.
    timer.current = setTimeout(() => setLayers((ls) => ls.slice(Math.max(0, ls.findIndex((x) => x.url === at)))), 1000);
  };

  useEffect(() => {
    if (lite) applyHue(NEUTRAL);
  }, [lite]);
  useEffect(() => {
    if (!url) {
      if (lite) setLayers([]);
      return;
    }
    wanted.current = url;
    // Encore montée, l'image ne se recharge pas : elle repasse devant telle quelle.
    const known = layers.find((l) => l.url === url);
    setLayers((ls) => (ls.at(-1)?.url === url ? ls : [...ls.filter((l) => l.url !== url).slice(-1), ls.find((l) => l.url === url) ?? { url, ready: false }]));
    if (known?.ready) show(url, known.hue);
  }, [url, lite]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onLoad = (l: Layer, img: HTMLImageElement) => {
    const hue = l.plain || lite ? null : tintOf(l.url, img);
    setLayers((ls) => ls.map((x) => (x.url === l.url ? { ...x, ready: true, hue } : x)));
    if (l.url === wanted.current) show(l.url, hue);
  };

  const onError = (l: Layer) => {
    if (!l.plain) return setLayers((ls) => ls.map((x) => (x.url === l.url ? { ...x, plain: true } : x)));
    // Pas d'image pour ce skin : celle du champion.
    const base = l.url.replace(/_[1-9]\d*\.jpg$/, "_0.jpg");
    const known = layers.find((x) => x.url === base);
    const instead = base !== l.url && wanted.current === l.url;
    setLayers((ls) => [...ls.filter((x) => x.url !== l.url && !(instead && x.url === base)), ...(instead ? [known ?? { url: base, ready: false }] : [])]);
    if (!instead) return;
    wanted.current = base;
    if (known?.ready) show(base, known.hue);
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
          onError={() => onError(l)}
        />
      ))}
    </div>
  );
}
