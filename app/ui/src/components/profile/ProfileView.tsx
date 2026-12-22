import type { CSSProperties, ReactNode } from "react";
import { pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { t } from "../../i18n";
import { profileIconUrl, winRate } from "../../profile-format";
import AnimatedNumber from "../AnimatedNumber";
import GameIcon from "../GameIcon";
import Skel from "../Skeleton";
import LpChart from "./LpChart";
import RankCard from "./RankCard";
import TopChampions from "./TopChampions";
import { useLp } from "./useLp";

interface Props {
  profile: PlayerProfile;
  catalog: Catalog | null;
  /** D'où vient le Riot ID (« Client League », « Profil d'un ami »…). */
  source: string;
  /** Cartes ajoutées sous la colonne de droite (Accueil : dernières parties). */
  children?: ReactNode;
  /** Affiché sous l'identité (écran Joueur : note personnelle). */
  note?: ReactNode;
}

/** Profil d'un joueur : identité, forme, rangs, courbe de LP, champions. Partagé par l'Accueil et l'écran Joueur. */
export default function ProfileView({ profile, catalog, source, children, note }: Props) {
  const lp = useLp(profile.puuid);
  const form = profile.recent;
  const wr = winRate(form.wins, form.games);
  return (
      <div className={children ? "profile-grid has-extra swap" : "profile-grid swap"} key={profile.puuid}>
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
          {note}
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
        {children && <div className="pcol pextra">{children}</div>}
      </div>
  );
}
