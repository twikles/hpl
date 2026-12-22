import { useMemo, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { filterGroups, ordered, statGroups, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer } from "./parts";

/** « Toutes les stats » : une ligne par stat, une colonne par joueur. */
export default function StatMatrix({ open, catalog }: { open: OpenMatch; catalog: Catalog | null }) {
  const [query, setQuery] = useState("");
  const players = ordered(open.match);
  const all = useMemo(() => statGroups(open.match), [open.match]);
  const groups = filterGroups(all, query);
  const shown = groups.reduce((n, g) => n + g.rows.length, 0);
  const cell = (i: number) => (players[i]!.puuid === open.puuid ? "mine" : "");
  return (
    <section className="gd-card gd-matrix">
      <div className="gd-matrix-head">
        <h2>{t("game.allStats")}</h2>
        <span className="muted">{t("game.statCount", { n: shown })}</span>
        <input type="search" aria-label={t("game.search")} placeholder={t("game.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {groups.length === 0 ? (
        <p role="status" className="muted">
          {t("game.noStat")}
        </p>
      ) : (
        <div className="gd-matrix-scroll">
          <table>
            <caption className="sr-only">{t("game.allStats")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("game.stat")}</th>
                {players.map((p, i) => (
                  <th key={p.puuid} scope="col" className={`${p.teamId === 100 ? "blue" : "red"} ${cell(i)}`}>
                    <ChampFace p={p} catalog={catalog} size={28} />
                    <span className="gd-col-name">{nameOfPlayer(p, catalog)}</span>
                    <span className="sr-only">
                      , {champOf(p, catalog)} #{i + 1}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.id}>
                <tr className="gd-cat">
                  <th scope="colgroup" colSpan={players.length + 1}>
                    {g.label}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.label}</th>
                    {r.values.map((v, i) => (
                      <td key={players[i]!.puuid} className={`mono ${cell(i)}`}>
                        {r.best[i] ? (
                          <strong>
                            {v}
                            <span className="sr-only"> ({t("game.best")})</span>
                          </strong>
                        ) : (
                          v
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}
