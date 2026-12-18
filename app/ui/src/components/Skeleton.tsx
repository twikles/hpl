import type { CSSProperties } from "react";

/** Bloc de chargement (lueur qui défile). Décoratif : l'état est annoncé ailleurs. */
export default function Skel({ w, h = 12, r, style }: { w?: number | string; h?: number; r?: number; style?: CSSProperties }) {
  return <span className="skel" aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />;
}
