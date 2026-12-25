import { useState, type ImgHTMLAttributes, type ReactNode } from "react";

interface Props extends Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "onError"> {
  src: string | undefined;
  /** À la place de l'image absente ou en erreur ; rien par défaut. */
  fallback?: ReactNode;
}

/** Image distante décorative (le nom est à côté) : en panne, jamais l'icône d'image cassée du navigateur. */
export default function Pic({ src, fallback = null, ...rest }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  return <img {...rest} src={src} alt="" onError={() => setFailed(src)} />;
}
