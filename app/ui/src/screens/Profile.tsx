import { useEffect, useState, type CSSProperties } from "react";
import { useBridge } from "../bridge";
import AnimatedNumber from "../components/AnimatedNumber";
import GameIcon from "../components/GameIcon";
import LpChart from "../components/profile/LpChart";
import PlayerSearch from "../components/profile/PlayerSearch";
import RankCard from "../components/profile/RankCard";
import TopChampions from "../components/profile/TopChampions";
import Skel from "../components/Skeleton";
import { pct } from "../format";
import { t } from "../i18n";
import type { Catalog } from "../generated/Catalog";
import type { LpPoint } from "../generated/LpPoint";
import type { RiotId } from "../generated/RiotId";
import type { PlayerView } from "../player";
import { profileErrorText, profileIconUrl, winRate } from "../profile-format";

interface Props {
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(): void;
}

type Lp = { puuid: string; points: LpPoint[] } | { puuid: string; error: string } | null;

function useLp(puuid: string | undefined): Lp {
  const bridge = useBridge();
  const [lp, setLp] = useState<Lp>(null);
  useEffect(() => {
    if (!puuid) return;
    let alive = true;
    setLp(null);
    bridge
      .getLp(puuid)
      .then((h) => alive && setLp({ puuid, points: h.points }))
      .catch((err: unknown) => {
        console.error("get_lp", err);
        if (alive) setLp({ puuid, error: profileErrorText(err) });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid]);
  return lp && lp.puuid === puuid ? lp : null;
}

function ProfileSkeleton() {
  return (
    <div className="profile-grid" aria-hidden="true">
      <div className="pcol">
        <div className="card id-card">
          <Skel w={88} h={88} r={18} />
          <div className="id-text">
            <Skel w={180} h={30} />
            <Skel w={110} h={12} />
          </div>
        </div>
        {[0, 1].map((i) => (
          <div className="rank-card" key={i}>
            <Skel w={70} h={10} />
            <div className="rank-main">
              <Skel w={48} h={48} r={12} />
              <Skel w={120} h={20} />
            </div>
            <Skel w="100%" h={4} />
          </div>
        ))}
      </div>
      <div className="pcol">
        <div className="card">
          <Skel w={120} h={10} />
          <Skel w="100%" h={180} r={8} style={{ marginTop: 16 }} />
        </div>
        <div className="card">
          <Skel w={160} h={10} />
          {[0, 1, 2].map((i) => (
            <Skel key={i} w="100%" h={40} r={8} style={{ marginTop: 10 }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Profile({ player, catalog, onSearch, onBack, onSettings }: Props) {
  const { profile, status, me, friend } = player;
  const lp = useLp(status === "ready" ? profile?.puuid : undefined);
  const search = <PlayerSearch friend={friend} onSearch={onSearch} onBack={onBack} canGoBack={Boolean(me)} />;

  if (status === "no_id") {
    return (
      <main className="profile">
        <div className="profile-bar">{search}</div>
        <div className="empty">
          <div className="empty-inner">
            <span className="pulse" aria-hidden="true" />
            <p>{t("profile.noId")}</p>
            <button type="button" className="seg wide" onClick={onSettings}>
              {t("common.openSettings")}
            </button>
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

  const source = friend ? t("profile.sourceFriend") : me?.source === "client" ? t("profile.sourceClient") : t("profile.sourceMine");
  const form = profile.recent;
  const wr = winRate(form.wins, form.games);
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
      <div className="profile-grid swap" key={profile.puuid}>
        <div className="pcol">
          <section className="card id-card" aria-label={t("profile.player")}>
            <span className="avatar">
              <GameIcon src={profileIconUrl(catalog, profile.profileIconId)} fallback={profile.gameName.slice(0, 1)} />
              <span className="level mono" title={t("profile.levelTitle")}>
                {profile.summonerLevel}
              </span>
            </span>
            <div className="id-text">
              <h1 className="champ-name">
                {profile.gameName}
                <span className="tag mono">#{profile.tagLine}</span>
              </h1>
              <span className="champ-sub">
                {t("profile.level", { level: profile.summonerLevel, source })}
              </span>
            </div>
          </section>
          <section className="card form-card" aria-label={t("profile.formAria")}>
            <span className="label">{t("profile.form", { games: form.games })}</span>
            <div className="form-row">
              <span className="form-wr mono">
                <AnimatedNumber value={wr} format={pct} />
              </span>
              <span className="mono form-wl">
                {t("rank.wins", { n: form.wins })} · <span className="loss">{t("rank.losses", { n: form.games - form.wins })}</span>
              </span>
            </div>
            <div className="bar" aria-hidden="true">
              <div style={{ "--v": wr } as CSSProperties} />
            </div>
          </section>
          <RankCard label={t("profile.solo")} entry={profile.solo} index={0} />
          <RankCard label={t("profile.flex")} entry={profile.flex} index={1} />
        </div>
        <div className="pcol">
          <section className="card" aria-label={t("profile.lpAria")}>
            <div className="card-head">
              <span className="label">{t("profile.lpTitle")}</span>
            </div>
            {lp === null ? (
              <Skel w="100%" h={200} r={8} />
            ) : "error" in lp ? (
              <p className="lp-empty">{lp.error}</p>
            ) : (
              <LpChart points={lp.points} />
            )}
          </section>
          <section className="card" aria-label={t("profile.topAria")}>
            <div className="card-head">
              <span className="label">{t("profile.topTitle")}</span>
            </div>
            <TopChampions champions={profile.topChampions} catalog={catalog} />
          </section>
        </div>
      </div>
    </main>
  );
}
