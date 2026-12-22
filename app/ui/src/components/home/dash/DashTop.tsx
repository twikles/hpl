import type { ReactNode } from "react";
import { t } from "../../../i18n";

/** Titre du tableau de bord ; les pastilles de file sont ajoutées quand un profil est affiché. */
export default function DashTop({ children }: { children?: ReactNode }) {
  return (
    <div className="dash-top">
      <span className="dash-house" aria-hidden="true">⌂</span>
      <h1>{t("tab.home")}</h1>
      <p>{t("dash.subtitle")}</p>
      {children}
    </div>
  );
}
