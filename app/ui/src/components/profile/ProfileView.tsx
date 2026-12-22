import type { CSSProperties, ReactNode } from "react";
import { pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { t } from "../../i18n";
import { profileIconUrl, winRate } from "../../profile-format";
import AnimatedNumber from "../AnimatedNumber";
import GameIcon from "../GameIcon";
import Art from "../home/dash/Art";
import { splashOf } from "../home/dash/dash-data";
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
  /** Colonne de droite, sous les rangs (note personnelle). */
  note?: ReactNode;
}

/** Profil d'un joueur : identité, forme, rangs, courbe de LP, champions. Écran Joueur, habillé comme le tableau de bord. */
export default function ProfileView({ profile, catalog, source, note }: Props) {
  const lp = useLp(profile.puuid);
  const form = profile.recent;
  const wr = winRate(form.wins, form.games);
  const main = profile.topChampions[0];
  return (
    <div className="profile-grid swap" key={profile.puuid}>
      <div className="pcol">
        <section className="dbox phero" aria-label={t("profile.player")}>
          {main && <Art className="dbox-art" src={splashOf(catalog, main.championId, main.championName)} />}
          <div className="id-card">
            <span className="avatar">
              <GameIcon src={profileIconUrl(catalog, profile.profileIconId)} fallback={profile.gameName.slice(0, 1)} />
              <span className="level mono" title={t("profile.levelTitle")}>
                {profile.summonerLevel}
              </span>
            </span>
            <div className="id-text">
              <h2 className="champ-name">
                {profile.gameName}
                <span className="tag mono">#{profile.tagLine}</span>
              </h2>
              <span className="champ-sub">
                {t("profile.level", { level: profile.summonerLevel, source })}
              </span>
            </div>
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
      <div className="pcol">
        <RankCard label={t("profile.solo")} entry={profile.solo} index={0} />
        <RankCard label={t("profile.flex")} entry={profile.flex} index={1} />
        {note}
      </div>
    </div>
  );
}
