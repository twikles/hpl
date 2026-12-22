import type { ReactNode } from "react";
import type { RiotId } from "../generated/RiotId";
import type { Catalog } from "../generated/Catalog";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import FriendActions from "../components/profile/FriendActions";
import PlayerSearch from "../components/profile/PlayerSearch";
import ProfileSkeleton from "../components/profile/ProfileSkeleton";
import ProfileView from "../components/profile/ProfileView";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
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

  const page = (bar: ReactNode, content: ReactNode, busy?: boolean) => (
    <main className="page profile" aria-busy={busy || undefined}>
      <PageHead icon={"\u263a"} title={t("tab.profile")} subtitle={t("page.profile.sub")} />
      <div className="filterbar">
        {search}
        {bar}
      </div>
      {content}
    </main>
  );

  if (!friend) {
    return page(
      null,
      <EmptyBox pulse>
        <p>{t("profile.searchPrompt")}</p>
      </EmptyBox>,
    );
  }

  if (status === "error") {
    return page(
      null,
      <EmptyBox>
        <p role="alert">{player.error}</p>
        <button type="button" className="seg wide" onClick={player.reload}>
          {t("common.retry")}
        </button>
      </EmptyBox>,
    );
  }

  if (!profile) {
    return page(
      <span className="loading-line" role="status">
        {t("profile.loading")}
      </span>,
      <ProfileSkeleton />,
      true,
    );
  }

  return page(
    status === "loading" && (
      <span className="loading-line" role="status">
        {t("profile.refreshing")}
      </span>
    ),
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
    />,
  );
}
