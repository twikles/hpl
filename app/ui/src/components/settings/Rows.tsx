import type { ReactNode } from "react";
import { tip } from "../../ui/Tips";

/** Une ligne « libellé + explication », contrôle à droite. */
export interface RowDef {
  key: string;
  label: string;
  /** Explication : en info-bulle, lue par les lecteurs d’écran. */
  help?: string;
  /** Aide affichée en clair : vie privée, action destructive, chiffre utile. */
  keep?: boolean;
  /** Élément que le libellé désigne (`<label for>`). */
  htmlFor?: string;
  control: ReactNode;
  /** Contenu sous la ligne (confirmation, liste). */
  below?: ReactNode;
  /** Choix subordonné à la ligne au-dessus : en retrait. */
  sub?: boolean;
  /** Sans effet tant que son interrupteur est coupé : masqué, sauf dans la recherche. */
  off?: boolean;
  /** Réglage fin, replié sous « Avancé ». */
  advanced?: boolean;
}

export function Row({ label, help, keep, htmlFor, control, below, sub }: RowDef) {
  const id = htmlFor ? `${htmlFor}-help` : undefined;
  const hidden = tip(keep ? null : help);
  return (
    <div className={sub ? "st-row st-sub" : "st-row"}>
      <div className="st-text" {...hidden}>
        {htmlFor ? (
          <label className="st-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="st-label">{label}</span>
        )}
        {help && (keep ? <p id={id}>{help}</p> : <span id={id} className="sr-only">{help}</span>)}
      </div>
      <div className="st-control" {...hidden}>
        {control}
      </div>
      {below && <div className="st-below">{below}</div>}
    </div>
  );
}

export function Switch({ id, checked, disabled, onChange }: { id: string; checked: boolean; disabled?: boolean; onChange(value: boolean): void }) {
  return <input id={id} className="st-switch" type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
}
