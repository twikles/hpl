import { useEffect, useRef, useState } from "react";

interface Layer {
  url: string;
  ready: boolean;
}

/**
 * Splash art du champion, très transparente, derrière le contenu central de
 * l'écran Build. Une nouvelle image se fond par-dessus l'ancienne, qui
 * n'est retirée qu'une fois le fondu terminé.
 */
export default function Backdrop({ url }: { url: string | null }) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLayers((ls) => {
      if (!url) return ls.map((l) => ({ ...l, ready: false }));
      if (ls.at(-1)?.url === url) return ls;
      return [...ls.filter((l) => l.url !== url).slice(-1), { url, ready: false }];
    });
  }, [url]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const onLoad = (u: string) => {
    setLayers((ls) => ls.map((l) => (l.url === u ? { ...l, ready: true } : l)));
    if (timer.current) clearTimeout(timer.current);
    // Retire les couches d'en dessous après le fondu (CSS : --d-big).
    timer.current = setTimeout(() => setLayers((ls) => ls.slice(ls.findIndex((l) => l.url === u))), 1100);
  };

  return (
    <div className="backdrop" aria-hidden="true">
      {layers.map((l) => (
        <img
          key={l.url}
          src={l.url}
          alt=""
          draggable={false}
          className={l.ready && l.url === url ? "on" : undefined}
          onLoad={() => onLoad(l.url)}
          onError={() => setLayers((ls) => ls.filter((x) => x.url !== l.url))}
        />
      ))}
    </div>
  );
}
