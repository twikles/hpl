import type { ReactNode } from "react";

interface Props {
  title: string;
  /** Onglets ou actions, poussés à droite. */
  children?: ReactNode;
}

/** En-tête commun à tous les écrans : titre, actions. */
export default function PageHead({ title, children }: Props) {
  return (
    <div className="dash-top">
      <h1>{title}</h1>
      {children && <div className="head-side">{children}</div>}
    </div>
  );
}
