import { useState } from "react";

/** Illustration Data Dragon décorative ; absente ou en erreur, le fond de la boîte reste. */
export default function Art({ src, className }: { src: string | null | undefined; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return <img className={className} src={src} alt="" draggable={false} decoding="async" onError={() => setFailed(src)} />;
}
