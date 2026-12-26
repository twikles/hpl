import type { SettingsPage } from "../../settings-pages";
import { useEffect, type ReactNode } from "react";
import { useToast } from "../../ui/Toasts";
import { readRankCache, useAccounts, type ActiveAccount } from "../../account";
import type { Catalog } from "../../generated/Catalog";
import type { RiotId } from "../../generated/RiotId";
import { t } from "../../i18n";
import type { PlayerView } from "../../player";
import type { OpenMatch } from "../match/match-data";
import { rankLabel } from "../../profile-format";
import { HistoryProvider } from "../profile/history-source";
import ProfileSkeleton from "../profile/ProfileSkeleton";
import Dashboard from "./dash/Dashboard";

interface Props {
  player: PlayerView;
  active: ActiveAccount;
  catalog: Catalog | null;
  /** La carte à côté du point fort. */
  meta: ReactNode;
  onSettings(page?: SettingsPage): void;
  onNavigate(tab: string): void;
  onSearch(id: RiotId): void;
  onMatch(match: OpenMatch): void;
}

/** Aucun compte lié : ouvrir le client League, ou saisir un Riot ID dans la carte du compte. */
function NoAccount({ onSettings }: { onSettings(page?: SettingsPage): void }) {
  const accounts = useAccounts();
  return (
    <section className="card home-card" aria-label={t("home.me.title")}>
      <div className="home-empty">
        <p>{t("account.homeEmpty")}</p>
        <div className="home-actions">
          {accounts && (
            <button type="button" className="seg" onClick={() => accounts.setPickerOpen(true)}>
              {t("account.addButton")}
            </button>
          )}
          <button type="button" className="seg" onClick={() => onSettings("accounts")}>
            {t("common.openSettings")}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Serveur injoignable : le compte lié et le dernier rang connu restent affichés, marqués « non actualisé ». */
function Offline({ player, active }: { player: PlayerView; active: ActiveAccount }) {
  const riotId = active.riotId;
  const cached = riotId ? readRankCache(riotId, active.account?.puuid) : null;
  const rank = !cached
    ? t("account.rankUnknown")
    : cached.entry
      ? `${rankLabel(cached.entry.tier, cached.entry.division)} · ${cached.entry.lp} LP`
      : t("account.unranked");
  return (
    <section className="card home-card" aria-label={t("home.me.title")}>
      <div className="home-me">
        {riotId && (
          <div className="home-id">
            <strong>
              {riotId.gameName}
              <span className="muted mono">#{riotId.tagLine}</span>
            </strong>
            {active.account && <span className="muted mono">{t("account.level", { level: active.account.summonerLevel })}</span>}
            <span className="mono">
              {rank}
              <span className="muted"> · {t("account.stale")}</span>
            </span>
          </div>
        )}
        <p role="alert" className="muted">
          {player.error}
        </p>
        <button type="button" className="seg wide" onClick={player.reload}>
          {t("common.retry")}
        </button>
      </div>
    </section>
  );
}

/** Cœur de l'Accueil : le tableau de bord du compte actif, sinon l'état qui l'empêche. */
export default function MeSection({ player, active, catalog, meta, onSettings, onNavigate, onSearch, onMatch }: Props) {
  // En avis, hors de la page : rien ne bouge dans l'écran.
  const toast = useToast();
  useEffect(() => {
    if (player.notice) toast({ kind: "info", text: player.notice });
  }, [player.notice, toast]);
  const state = (card: ReactNode) => (
    <>
      <h1 className="sr-only">{t("tab.home")}</h1>
      <div className="hm-state">{card}</div>
      <div className="hm-state-foot">{meta}</div>
    </>
  );
  if (active.riotId === null || player.status === "no_id") return state(<NoAccount onSettings={onSettings} />);
  // Un rechargement raté garde le tableau de bord déjà affiché.
  if (player.status === "error" && !player.profile) return state(<Offline player={player} active={active} />);
  const profile = player.profile;
  if (!profile) {
    return state(
      <div aria-busy="true" role="status">
        <span className="sr-only">{t("profile.loading")}</span>
        <ProfileSkeleton />
      </div>,
    );
  }
  const source = player.me?.source === "client" ? t("profile.sourceClient") : t("profile.sourceMine");
  return (
    <HistoryProvider puuid={profile.puuid}>
      <Dashboard key={profile.puuid} profile={profile} catalog={catalog} source={source} meta={meta} onNavigate={onNavigate} onSearch={onSearch} onMatch={onMatch} />
    </HistoryProvider>
  );
}
