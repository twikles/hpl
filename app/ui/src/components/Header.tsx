import { t } from "../i18n";
import UpdateBanner from "./UpdateBanner";
import type { AppState } from "../generated/AppState";
import { TABS, tabLabel, type Tab } from "../tabs";

export type { Tab };

interface Props {
  state: AppState | null;
  tab: Tab;
  onTab(t: Tab): void;
}

export default function Header({ state, tab, onTab }: Props) {
  const connected = state !== null && state.lcu !== "disconnected";
  // Simple pastille : le détail (patch, tranche) est dans les Réglages.
  const conn = connected ? t("header.connected") : t("header.disconnected");
  const current = (t: Tab) => (tab === t ? ("page" as const) : undefined);
  return (
    <header className="header">
      <div className="wordmark" aria-label="HPL">
        HPL<span>_</span>
      </div>
      <nav className="tabs" aria-label={t("header.screens")}>
        {TABS.map((def) => (
          <button
            key={def.id}
            type="button"
            className="tab"
            aria-current={current(def.id)}
            onClick={() => onTab(def.id)}
          >
            {tabLabel(def.labelKey)}
          </button>
        ))}
      </nav>
      <div className="spacer" />
      <UpdateBanner />
      <span className="conn" role="img" aria-label={conn} title={conn}>
        <span className={connected ? "dot on" : "dot"} aria-hidden="true" />
      </span>
    </header>
  );
}
