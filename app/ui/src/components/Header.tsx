import UpdateBanner from "./UpdateBanner";
import { bracketTag } from "../format";
import type { AppState } from "../generated/AppState";

export type Tab = "selection" | "profile" | "history" | "settings";

interface Props {
  state: AppState | null;
  tab: Tab;
  onTab(t: Tab): void;
}

export default function Header({ state, tab, onTab }: Props) {
  const connected = state !== null && state.lcu !== "disconnected";
  const patch = state?.patch ?? state?.stats?.patch ?? "—";
  // Tranche des stats affichées, sinon celle qui sera demandée.
  const bracket = state?.stats?.bracket ?? state?.bracket;
  const current = (t: Tab) => (tab === t ? ("page" as const) : undefined);
  return (
    <header className="header">
      <div className="wordmark" aria-label="HPL">
        HPL<span>_</span>
      </div>
      <nav className="tabs" aria-label="Écrans">
        <button type="button" className="tab" aria-current={current("selection")} onClick={() => onTab("selection")}>
          Sélection
        </button>
        <button type="button" className="tab" aria-current={current("profile")} onClick={() => onTab("profile")}>
          Profil
        </button>
        <button type="button" className="tab" aria-current={current("history")} onClick={() => onTab("history")}>
          Historique
        </button>
        <button type="button" className="tab" aria-current={current("settings")} onClick={() => onTab("settings")}>
          Réglages
        </button>
      </nav>
      <div className="spacer" />
      <UpdateBanner />
      <div className="status">
        <span className="status-conn">
          <span className={connected ? "dot on" : "dot"} aria-hidden="true" />
          {connected ? "client connecté" : "client non détecté"}
        </span>
        <span>patch {patch}</span>
        <span>EUW · {bracket ? bracketTag(bracket) : "—"}</span>
      </div>
    </header>
  );
}
