import type { ReactNode } from "react";

interface Props {
  /** Pictogramme décoratif, le même que dans le menu. */
  icon: ReactNode;
  title: string;
  /** Onglets ou actions, poussés à droite. */
  children?: ReactNode;
}

/** En-tête commun à tous les écrans : pictogramme, titre, actions. */
export default function PageHead({ icon, title, children }: Props) {
  return (
    <div className="dash-top">
      <span className="dash-house" aria-hidden="true">{icon}</span>
      <h1>{title}</h1>
      {children && <div className="head-side">{children}</div>}
    </div>
  );
}
