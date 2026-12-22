import type { RiotId } from "../generated/RiotId";
import type { Catalog } from "../generated/Catalog";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import FriendActions from "../components/profile/FriendActions";
import PlayerSearch from "../components/profile/PlayerSearch";
import ProfileSkeleton from "../components/profile/ProfileSkeleton";
import ProfileView from "../components/profile/ProfileView";
import { t } from "../i18n";
import type { PlayerView } from "../player";

interface Props {
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onNavigate(tab: string): void;
}

/** Écran « Joueur » : recherche du profil d'un ami ou de n'importe quel joueur par Riot ID (mon profil est à l'Accueil). */
export default function Profile({ player, catalog, onSearch, onBack, onNavigate }: Props) {
  const { profile, status, me, friend } = player;
  // Revenir de la recherche ramène à l'Accueil, où se trouve mon profil.
  const back = () => {
    onBack();
    onNavigate("home");
  };
  const search = <PlayerSearch friend={friend} onSearch={onSearch} onBack={back} canGoBack={Boolean(me)} />;

  if (!friend) {
    return (
      <main className="profile">
        <div className="profile-bar">{search}</div>
        <div className="empty">
          <div className="empty-inner">
            <span className="pulse" aria-hidden="true" />
            <p>{t("profile.searchPrompt")}</p>
          </div>
        </div>
      </main>
    );
  }

  if (status === "error") {
    return (
      <main className="profile">
        <div className="profile-bar">{search}</div>
        <div className="empty">
          <div className="empty-inner notice-row">
            <p role="alert">{player.error}</p>
            <button type="button" className="seg wide" onClick={player.reload}>
              {t("common.retry")}
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="profile" aria-busy="true">
        <div className="profile-bar">
          {search}
          <span className="loading-line" role="status">
            {t("profile.loading")}
          </span>
        </div>
        <ProfileSkeleton />
      </main>
    );
  }

  return (
    <main className="profile">
      <div className="profile-bar">
        {search}
        {status === "loading" && (
          <span className="loading-line" role="status">
            {t("profile.refreshing")}
          </span>
        )}
      </div>
      <ProfileView
        profile={profile}
        catalog={catalog}
        source={t("profile.sourceFriend")}
        note={
          profile.puuid && (
            <>
              <FriendActions profile={profile} onNavigate={onNavigate} />
              <PlayerNoteBox
                key={profile.puuid}
                className="card"
                puuid={profile.puuid}
                riotId={{ gameName: profile.gameName, tagLine: profile.tagLine }}
              />
            </>
          )
        }
      />
    </main>
  );
}
