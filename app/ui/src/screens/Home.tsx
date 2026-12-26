import { useActiveAccount } from "../account";
import MeSection from "../components/home/MeSection";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

/** Accueil : le tableau de bord du compte actif. */
export default function Home({ player, catalog, onSettings, onNavigate, onSearch, onMatch }: TabProps) {
  const account = useActiveAccount();
  return (
    <main className="hm" aria-label={t("tab.home")}>
        <MeSection
          player={player}
          active={account}
          catalog={catalog}
          meta={
            <button type="button" className="kb" onClick={() => onSettings("overlay")}>
              {t("dash.overlays")}
            </button>
          }
          onSettings={onSettings}
          onNavigate={onNavigate}
          onSearch={onSearch}
          onMatch={onMatch}
        />
    </main>
  );
}
