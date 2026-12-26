import { tip } from "../../ui/Tips";
import type { Catalog } from "../../generated/Catalog";
import type { LadderEntry } from "../../generated/LadderEntry";
import { count, pct, ROLE_LABEL } from "../../format";
import { t, numberFormat } from "../../i18n";
import { profileIconUrl, tierFr, tierKey } from "../../profile-format";
import Art from "../home/dash/Art";
import { centeredOf } from "../home/dash/dash-data";
import { TierGem } from "../profile/RankCard";
import RoleIcon from "../tierlist/RoleIcon";
import ChampRow from "./ChampRow";
import Pic from "../Pic";

const ratio = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const nameOf = (e: LadderEntry): string | null => (e.gameName ? `${e.gameName}#${e.tagLine ?? ""}` : null);

interface Props {
  entries: LadderEntry[];
  catalog: Catalog | null;
  /** Région du classement (`EUW`). */
  region: string;
  /** Absent : les noms ne s'ouvrent pas. */
  onOpen?: (e: LadderEntry) => void;
}

/** Les trois premiers, de gauche à droite (l'ordre de lecture est l'ordre affiché). */
export default function Podium({ entries, region, catalog, onOpen }: Props) {
  return (
    <ol className="lad-podium" aria-label={t("ladder.podium")}>
      {entries.slice(0, 3).map((e) => {
        const name = nameOf(e);
        const icon = e.profileIconId !== null ? profileIconUrl(catalog, e.profileIconId) : undefined;
        return (
          <li key={e.puuid} className={`lad-place p${e.rank} tier-${tierKey(e.tier)}`} value={e.rank}>
            {e.topChampions[0] !== undefined && <Art src={centeredOf(catalog, e.topChampions[0], "")} className="lad-art" />}
            <div className="lad-head">
              <span className="lad-rank mono" aria-label={t("ladder.place", { n: e.rank })}>
                {e.rank}
              </span>
              <span className="lad-zone">{region}</span>
              {e.mainRole && (
                <span className="lad-role" {...tip(ROLE_LABEL[e.mainRole])}>
                  <RoleIcon role={e.mainRole} />
                  <span className="sr-only">{ROLE_LABEL[e.mainRole]}</span>
                </span>
              )}
            </div>
            <div className="lad-who">
              <Pic src={icon} width="40" height="40" fallback={<span className="lad-noicon" aria-hidden="true" />} />
              {name && !onOpen ? (
                <span className="lad-name">
                  {e.gameName}
                  <span>#{e.tagLine}</span>
                </span>
              ) : name ? (
                <button type="button" className="lad-name" aria-label={t("ladder.open", { name })} onClick={() => onOpen?.(e)}>
                  {e.gameName}
                  <span>#{e.tagLine}</span>
                </button>
              ) : (
                <span className="muted lad-name">{t("ladder.unnamed")}</span>
              )}
            </div>
            <div className="lad-score">
              <TierGem tier={e.tier} />
              <strong className="mono">{count(e.lp)} LP</strong>
            </div>
            <span className="mono muted">
              {tierFr(e.tier)} {"\u00b7"} {t("rank.wins", { n: e.wins })} {t("rank.losses", { n: e.losses })} {"\u00b7"} {pct(e.winRate)}
            </span>
            <div className="lad-foot">
              <span className="muted">{t("ladder.games", { n: count(e.games) })}</span>
              <ChampRow ids={e.topChampions} catalog={catalog} />
              {typeof e.kda === "number" && <span className="mono">{t("ladder.kda", { n: ratio.format(e.kda) })}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
