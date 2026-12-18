import { useEffect, useState, type ReactNode } from "react";

interface Props {
  /** URL Data Dragon ; absente ou en erreur → `fallback`. */
  src: string | undefined;
  fallback: ReactNode;
  className?: string;
}

/** Icône Data Dragon décorative (le nom est toujours affiché à côté). */
export default function GameIcon({ src, fallback, className }: Props) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setFailed(false);
    setReady(false);
  }, [src]);
  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      className={`gi${ready ? " ready" : ""}${className ? ` ${className}` : ""}`}
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      onLoad={() => setReady(true)}
      onError={() => setFailed(true)}
    />
  );
}
