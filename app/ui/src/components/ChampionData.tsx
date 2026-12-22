import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { count, pct, ROLE_LABEL } from "../format";
import type { Catalog } from "../generated/Catalog";
import type { ChampionTrend } from "../generated/ChampionTrend";
import type { Matchup } from "../generated/Matchup";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import { t } from "../i18n";
import { championImage, championName } from "../profile-format";

interface Props {
  championId: number;
  tier: string | null;
  max: string | null;
  catalog: Catalog | null;
}

/** `undefined` : en cours ; `null` : aucune donnée (`not_found`) ; `false` : indisponible. */
type Result<T> = T | null | false | undefined;

/** Courbe par patch et duels de voie d'un champion (calculés par le serveur sur ses parties). */
export default function ChampionData({ championId, tier, max, catalog }: Props) {
  const bridge = useBridge();
  const [trend, setTrend] = useState<Result<ChampionTrend>>(undefined);
  const [duels, setDuels] = useState<Result<MatchupsResponse>>(undefined);

  useEffect(() => {
    let alive = true;
    setTrend(undefined);
    setDuels(undefined);
    const failed = (err: unknown) => (err === "not_found" ? null : false);
    bridge
      .getChampionPatches(championId, null, tier, max)
      .then((d) => alive && setTrend(d))
      .catch((err: unknown) => alive && setTrend(failed(err)));
    bridge
      .getChampionMatchups(championId, null, tier, max)
      .then((d) => alive && setDuels(d))
      .catch((err: unknown) => alive && setDuels(failed(err)));
    return () => {
      alive = false;
    };
  }, [bridge, championId, tier, max]);

  const list = (title: string, rows: Matchup[]) => (
    <div>
      <h3 className="label">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">{t("champpage.noDuel")}</p>
      ) : (
        <ul className="pc-entry">
          {rows.map((m) => {
            const img = championImage(catalog, m.opponentId, "");
            return (
              <li key={m.opponentId}>
                <span>
                  {img && <img src={img} alt="" width="24" height="24" />} {championName(catalog, m.opponentId, "")}
                </span>
                <span className="mono">
                  {pct(m.winRate)} <span className="muted">{t("champpage.games", { n: count(m.games) })}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <>
      {duels !== false && duels !== undefined && (
        <section className="card" aria-label={t("champpage.duels")}>
          <h2 className="label">{t("champpage.duels")}</h2>
          {duels === null || (duels.best.length === 0 && duels.worst.length === 0) ? (
            <p className="muted">{t("champpage.noDuels")}</p>
          ) : (
            <>
              <p className="muted">
                {t("champpage.duelsFor", { role: ROLE_LABEL[duels.role], patch: duels.patch })}
              </p>
              {list(t("champpage.best"), duels.best)}
              {list(t("champpage.worst"), duels.worst)}
            </>
          )}
        </section>
      )}

      {trend && trend.points.length > 0 && (
        <section className="card" aria-label={t("champpage.trend")}>
          <table>
            <caption className="label">{t("champpage.trend")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("champpage.patch")}</th>
                <th scope="col">{t("champpage.winRate")}</th>
                <th scope="col">{t("champpage.pickRate")}</th>
                <th scope="col">{t("champpage.banRate")}</th>
                <th scope="col">{t("champpage.sample")}</th>
              </tr>
            </thead>
            <tbody>
              {trend.points.map((p) => (
                <tr key={p.patch}>
                  <th scope="row">{p.patch}</th>
                  <td className="mono">{p.games === 0 ? "\u2014" : pct(p.winRate)}</td>
                  <td className="mono">{pct(p.pickRate)}</td>
                  <td className="mono">{pct(p.banRate)}</td>
                  <td className="mono muted">
                    {count(p.games)}
                    {p.lowData && ` \u00b7 ${t("champpage.lowData")}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
