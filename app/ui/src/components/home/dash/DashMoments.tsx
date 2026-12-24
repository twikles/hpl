import { t, type TKey, dateFormat } from "../../../i18n";
import type { Catalog } from "../../../generated/Catalog";
import type { MatchSummary } from "../../../generated/MatchSummary";
import { championImage, championName, duration, queueName, since } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import Icon from "../../Icon";
import type { Moment, MomentKind } from "../../profile/dashboard-format";
import Art from "./Art";
import { centeredOf } from "./dash-data";

const KIND: Record<MomentKind, TKey> = {
  penta: "dash.moment.penta",
  quadra: "dash.moment.quadra",
  triple: "dash.moment.triple",
  firstBlood: "dash.moment.firstBlood",
};

const day = dateFormat({ day: "numeric", month: "short" });

/** Le dernier fait marquant en grand, les deux précédents à côté. */
interface Props {
  moments: Moment[];
  matches: MatchSummary[];
  loading: boolean;
  catalog: Catalog | null;
  onAll(): void;
}

export default function DashMoments({ moments, matches, loading, catalog, onAll }: Props) {
  const [first, ...rest] = moments;
  const length = matches.find((m) => m.matchId === first?.matchId)?.durationS;
  return (
    <section className={`dbox dmoments${rest.length === 0 ? " solo" : ""}`} aria-label={t("dash.moments")}>
      {first ? (
        <div className="dmoment-big">
          <Art className="dbox-art" src={centeredOf(catalog, first.championId, first.championName)} />
          <span className={`dmoment-res ${first.win ? "win" : "loss"}`}>{t(first.win ? "home.res.win" : "home.res.loss")}</span>
          {length !== undefined && <span className="dmoment-time">{duration(length)}</span>}
          <span className="dmoment-line">
          <GameIcon src={championImage(catalog, first.championId, first.championName)} fallback={<span className="dnoimg" />} />
          <span className="dmoment-text">
            <strong>
              {t(KIND[first.kind])}
              {first.count > 1 && ` ×${first.count}`}
            </strong>
            <small>
              {championName(catalog, first.championId, first.championName)} · {queueName(first.queueId)} · {since(first.at, Date.now())}
            </small>
            <strong>
              {first.kills} / {first.deaths} / {first.assists}
            </strong>
          </span>
          </span>
        </div>
      ) : (
        loading ? <span className="skel fill" aria-hidden="true" /> : <p className="dbox-empty">{t("dash.moments.empty")}</p>
      )}
      <div className="dmoment-list">
        <ul>
          {rest.slice(0, 2).map((m) => (
            <li key={`${m.matchId}-${m.kind}`}>
              <GameIcon src={championImage(catalog, m.championId, m.championName)} fallback={<span className="dnoimg" />} />
              <span>
                <strong>{t(KIND[m.kind])}</strong>
                <small>
                  <span className="sr-only">{championName(catalog, m.championId, m.championName)}, </span>
                  {day.format(new Date(m.at))}
                </small>
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="dbox-more" onClick={onAll}>
          {t("dash.seeAll")}
          <Icon name="chevronRight" size={11} />
        </button>
      </div>
    </section>
  );
}
