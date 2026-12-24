import type { ReactNode } from "react";

/** Bloc central des états vides et des erreurs, identique sur tous les écrans. */
export default function EmptyBox({ pulse, actions, children }: { pulse?: boolean; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="page-empty">
      {pulse && <span className="pulse" aria-hidden="true" />}
      {children}
      {actions && <div className="page-empty-actions">{actions}</div>}
    </div>
  );
}
