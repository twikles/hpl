import { readRankCache, useAccounts, type ActiveAccount } from "../../account";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import type { PlayerView } from "../../player";
import { rankLabel } from "../../profile-format";
import { HistoryProvider } from "../profile/history-source";
import ProfileSkeleton from "../profile/ProfileSkeleton";
import ProfileView from "../profile/ProfileView";
import RecentGames from "../profile/RecentGames";
import Tiles from "../profile/Tiles";

interface Props {
  player: PlayerView;
  active: ActiveAccount;
  catalog: Catalog | null;
  onSettings(): void;
  onNavigate(tab: string): void;
}

/** Aucun compte lié : ouvrir le client League, ou saisir un Riot ID dans la carte du compte. */
function NoAccount({ onSettings }: { onSettings(): void }) {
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
          <button type="button" className="seg" onClick={onSettings}>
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

/** Tête de l'Accueil : le profil du compte actif (même contenu que l'écran Joueur) et ses dernières parties. */
export default function MeSection({ player, active, catalog, onSettings, onNavigate }: Props) {
  if (active.riotId === null || player.status === "no_id") return <NoAccount onSettings={onSettings} />;
  if (player.status === "error") return <Offline player={player} active={active} />;
  const profile = player.profile;
  if (!profile) {
    return (
      <div aria-busy="true" role="status">
        <span className="sr-only">{t("profile.loading")}</span>
        <ProfileSkeleton />
      </div>
    );
  }
  const source = player.me?.source === "client" ? t("profile.sourceClient") : t("profile.sourceMine");
  return (
    <ProfileView profile={profile} catalog={catalog} source={source}>
      <HistoryProvider puuid={profile.puuid}>
        <Tiles puuid={profile.puuid} />
        <RecentGames puuid={profile.puuid} catalog={catalog} onNavigate={onNavigate} />
      </HistoryProvider>
    </ProfileView>
  );
}
