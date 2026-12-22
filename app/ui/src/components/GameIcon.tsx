import { useState, type ReactNode } from "react";

interface Props {
  /** URL Data Dragon ; absente ou en erreur → `fallback`. */
  src: string | undefined;
  fallback: ReactNode;
  className?: string;
  /** Ne charge l'image qu'à son approche de l'écran (grilles). */
  lazy?: boolean;
}

/** Icône Data Dragon décorative (le nom est toujours affiché à côté). */
export default function GameIcon({ src, fallback, className, lazy }: Props) {
  // L'état est lié à l'URL : un effet de remise à zéro effacerait le `load` d'une image en cache.
  const [failedSrc, setFailed] = useState<string | null>(null);
  const [readySrc, setReady] = useState<string | null>(null);
  const failed = failedSrc === src;
  const ready = readySrc === src;
  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      className={`gi${ready ? " ready" : ""}${className ? ` ${className}` : ""}`}
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      loading={lazy ? "lazy" : undefined}
      onLoad={() => setReady(src)}
      onError={() => setFailed(src)}
    />
  );
}
