import type { ReactNode } from "react";

/** Bloc central des états vides et des erreurs, identique sur tous les écrans. */
export default function EmptyBox({ pulse, children }: { pulse?: boolean; children: ReactNode }) {
  return (
    <div className="page-empty">
      {pulse && <span className="pulse" aria-hidden="true" />}
      {children}
    </div>
  );
}
