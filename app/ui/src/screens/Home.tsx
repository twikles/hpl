import { useActiveAccount } from "../account";
import { OverlaysTile } from "../components/home/dash/DashTiles";
import MeSection from "../components/home/MeSection";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

/** Accueil : le tableau de bord du compte actif. */
export default function Home({ player, catalog, onSettings, onNavigate, onSearch, onMatch }: TabProps) {
  const account = useActiveAccount();
  return (
    <main className="dashboard" aria-label={t("tab.home")}>
      <div className="dash-view">
        <MeSection
          player={player}
          active={account}
          catalog={catalog}
          meta={<OverlaysTile onOpen={() => onSettings("overlay")} />}
          onSettings={onSettings}
          onNavigate={onNavigate}
          onSearch={onSearch}
          onMatch={onMatch}
        />
      </div>
    </main>
  );
}
