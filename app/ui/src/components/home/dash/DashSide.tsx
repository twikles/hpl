// Blocs du profil : champions, rôles.
import { tip as bubble } from "../../../ui/Tips";
import type { ChampionMastery } from "../../../generated/ChampionMastery";
import Icon from "../../Icon";
import RoleIcon from "../../tierlist/RoleIcon";
import { ROLE_LABEL, count, pct } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import { t, numberFormat, plural } from "../../../i18n";
import { championImage, championName } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import type { ChampionResult, RoleResult } from "../../profile/dashboard-format";

const one = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });

interface ChampionsProps {
  top: ChampionResult[];
  rest: ChampionResult[];
  /** D'où viennent les chiffres (saison ou dernières parties) et où en est l'import. */
  source: string;
  catalog: Catalog | null;
  /** Compte du client seulement ; absente sinon. */
  mastery?: ReadonlyMap<number, ChampionMastery> | null;
  onAll(): void;
}

export function DashChampions({ top, rest, source, catalog, mastery, onAll }: ChampionsProps) {
  // La maîtrise reste au survol : rien de plus à l'écran.
  const tip = (id: number, name: string) => {
    const m = mastery?.get(id);
    return m ? `${name} · ${t("dash.mastery", { level: m.level, points: count(m.points) })}` : name;
  };
  // Podium : le plus joué au milieu.
  const podium = [top[1], top[0], top[2]];
  return (
    <section className="dbox dperf" aria-labelledby="dash-perf" {...bubble(source)}>
      <h2 id="dash-perf">
        <Icon name="champion" size={14} /> {t("dash.champions")}
      </h2>
      <p className="sr-only">
        {source}
      </p>
      {top.length === 0 ? (
        <p className="dbox-empty">{t("history.empty")}</p>
      ) : (
        <>
          <div className="dpodium">
            {podium.map((c, i) =>
              c ? (
                <div key={c.championId} className={i === 1 ? "first" : ""} {...bubble(tip(c.championId, championName(catalog, c.championId, c.championName)))}>
                  <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={<span className="dnoimg" />} />
                  <span>{championName(catalog, c.championId, c.championName)}</span>
                  <strong>
                    {t("rank.wins", { n: c.wins })} - {t("rank.losses", { n: c.losses })}
                  </strong>
                  <small>
                    {one.format(c.avgKills)}/{one.format(c.avgDeaths)}/{one.format(c.avgAssists)}
                  </small>
                </div>
              ) : (
                <div key={i} />
              ),
            )}
          </div>
          <div className="dminis">
            {rest.slice(0, 5).map((c) => (
              <span key={c.championId} {...bubble(tip(c.championId, championName(catalog, c.championId, c.championName)))}>
                <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={<span className="dnoimg" />} />
                <span className="sr-only">{tip(c.championId, championName(catalog, c.championId, c.championName))}</span>
              </span>
            ))}
            <button type="button" onClick={onAll} aria-label={t("dash.champions.all")}>
              {t("dash.champions.allShort")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function DashLanes({ roles, source }: { roles: RoleResult[]; source: string }) {
  return (
    <section className="dlanes-box" aria-label={t("dash.lanes")} {...bubble(source)}>
      <ul className="dlanes">
        {roles.map((r) => (
          <li key={r.role}>
            <RoleIcon role={r.role} />
            <span className="sr-only">{ROLE_LABEL[r.role]}</span>
            <strong>{r.winRate === null ? "—" : pct(r.winRate)}</strong>
            <small>
              {r.games} {t(plural(r.games) ? "games.many" : "games.one")}
            </small>
          </li>
        ))}
      </ul>
      <p className="sr-only">{source}</p>
    </section>
  );
}
