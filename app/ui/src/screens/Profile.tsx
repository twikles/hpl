import { useEffect, useState, type ReactNode } from "react";
import type { RiotId } from "../generated/RiotId";
import type { Catalog } from "../generated/Catalog";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import FriendActions from "../components/profile/FriendActions";
import MyAccounts from "../components/profile/MyAccounts";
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
  /** Le menu demande mon Lens. */
  lensAsked?: boolean;
  onLensShown?(): void;
}

/** Écran « Joueur » : profil d'un ami ou d'un joueur trouvé par la recherche du haut (mon profil est à l'Accueil). */
export default function Profile({ player, catalog, onSearch, onBack, onNavigate, onMatch, lensAsked = false, onLensShown }: Props) {
  const [tab, setTab] = useState<ProfileTab>("overview");
  const { profile, status, me, friend } = player;
  useEffect(() => {
    if (!lensAsked) return;
    setTab("lens");
    onLensShown?.();
  }, [lensAsked, onLensShown]);
  // Revenir de la recherche ramène à l'Accueil, où se trouve mon profil.
  const back = () => {
    onBack();
    onNavigate("home");
  };
  // Mon profil ouvert d'ici (rang du tableau de bord) reste le mien.
  const own = Boolean(me && friend && sameId(me.riotId, friend));

  const goBack = !own && friend && me && (
    <button type="button" className="seg back" onClick={back}>
      {t("search.back")}
    </button>
  );

  const page = (bar: ReactNode, content: ReactNode, busy?: boolean) => (
    <main className={friend && profile && tab !== "lens" ? "page profile shown" : "page profile"} aria-busy={busy || undefined}>
      <PageHead title={t("profile.title")}>
        {/* Dans l'en-tête : la bannière du joueur reste en haut de l'écran. */}
        {goBack}
        {bar}
        {friend && profile && (
          <>
            <div className="head-tabs">
              <button type="button" aria-pressed={tab === "champions"} onClick={() => setTab(tab === "champions" ? "overview" : "champions")}>
                {t("profile.tab.champions")}
              </button>
              <button type="button" aria-pressed={tab === "lens"} onClick={() => setTab(tab === "lens" ? "overview" : "lens")}>
                {t("profile.tab.lens")}
              </button>
            </div>
          </>
        )}
      </PageHead>
      {content}
    </main>
  );

  if (!friend) {
    return page(
      null,
      <>
        <EmptyBox
          // Sans Riot ID connu, il y a quelque chose à régler avant de chercher.
          actions={
            !me && (
              <button type="button" className="seg wide" onClick={() => onNavigate("settings")}>
                {t("common.openSettings")}
              </button>
            )
          }
        >
          <p>{t("profile.searchPrompt")}</p>
        </EmptyBox>
        <div className="pf-home">
          <Friends catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} />
          <MyAccounts />
        </div>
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
    (status === "loading" || player.notice) && (
      <span className="loading-line" role="status">
        {status === "loading" ? t("profile.refreshing") : player.notice}
      </span>
    ),
    <>
      <ProfileView
        own={own}
        tab={tab}
        onTab={setTab}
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
      />
      {own && tab === "overview" && (
        <div className="pf-home">
          <Friends catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} />
          <MyAccounts />
        </div>
      )}
    </>,
  );
}
