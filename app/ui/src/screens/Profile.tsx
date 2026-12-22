import Icon from "../components/Icon";
import { useState, type ReactNode } from "react";
import type { RiotId } from "../generated/RiotId";
import type { Catalog } from "../generated/Catalog";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import FriendActions from "../components/profile/FriendActions";
import PlayerSearch from "../components/profile/PlayerSearch";
import ProfileSkeleton from "../components/profile/ProfileSkeleton";
import ProfileView, { type ProfileTab } from "../components/profile/ProfileView";
import type { OpenMatch } from "../components/match/match-data";
import Friends from "../components/home/Friends";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { t } from "../i18n";
import { sameId } from "../components/search/recent";
import type { PlayerView } from "../player";

interface Props {
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onNavigate(tab: string): void;
  onMatch(match: OpenMatch): void;
}

/** Écran « Joueur » : recherche du profil d'un ami ou de n'importe quel joueur par Riot ID (mon profil est à l'Accueil). */
export default function Profile({ player, catalog, onSearch, onBack, onNavigate, onMatch }: Props) {
  const [tab, setTab] = useState<ProfileTab>("overview");
  const [refresh, setRefresh] = useState(0);
  const { profile, status, me, friend } = player;
  // Revenir de la recherche ramène à l'Accueil, où se trouve mon profil.
  const back = () => {
    onBack();
    onNavigate("home");
  };
  const search = <PlayerSearch friend={friend} onSearch={onSearch} onBack={back} canGoBack={Boolean(me)} />;

  const page = (bar: ReactNode, content: ReactNode, busy?: boolean) => (
    <main className="page profile" aria-busy={busy || undefined}>
      <PageHead icon={<Icon name="player" size={22} />} title={t("tab.profile")} subtitle={t("page.profile.sub")}>
        {/* Dans l'en-tête : la bannière du joueur reste en haut de l'écran. */}
        {search}
        {bar}
        {friend && profile && (
          <>
            <button
              type="button"
              className="drefresh"
              onClick={() => {
                player.reload();
                setRefresh((n) => n + 1);
              }}
            >
              {t("dash.refresh")}
            </button>
            <div className="head-tabs" role="group" aria-label={t("profile.tabs")}>
              {(["overview", "champions"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={tab === v} onClick={() => setTab(v)}>
                  {t(v === "overview" ? "profile.tab.overview" : "profile.tab.champions")}
                </button>
              ))}
            </div>
          </>
        )}
      </PageHead>
      {content}
    </main>
  );

  // Mon profil ouvert d'ici (rang du tableau de bord) reste le mien.
  const own = Boolean(me && friend && sameId(me.riotId, friend));

  if (!friend) {
    return page(
      null,
      <>
        <EmptyBox pulse>
          <p>{t("profile.searchPrompt")}</p>
        </EmptyBox>
        <Friends catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} />
      </>,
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
      own={own}
      tab={tab}
      onTab={setTab}
      refresh={refresh}
      onSearch={onSearch}
      onMatch={onMatch}
      profile={profile}
      catalog={catalog}
      source={t(!own ? "profile.sourceFriend" : me?.source === "client" ? "profile.sourceClient" : "profile.sourceMine")}
      note={
        profile.puuid && (
          <>
            {!own && <FriendActions profile={profile} onNavigate={onNavigate} />}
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
