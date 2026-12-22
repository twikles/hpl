import type { ReactNode } from "react";
import { t } from "../../../i18n";
import PageHead from "../../page/PageHead";

/** Titre du tableau de bord ; les pastilles de file sont ajoutées quand un profil est affiché. */
export default function DashTop({ children }: { children?: ReactNode }) {
  return (
    <PageHead icon={"\u2302"} title={t("tab.home")} subtitle={t("dash.subtitle")}>
      {children}
    </PageHead>
  );
}
