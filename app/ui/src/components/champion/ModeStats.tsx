import Info from "../page/Info";
import type { ReactNode } from "react";
import { useBridge } from "../../bridge";
import { count, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ModeChoice } from "../../generated/ModeChoice";
import { t } from "../../i18n";
import ModeFailure from "../tierlist/ModeFailure";
import { collected, MODE_LABEL } from "../tierlist/mode-format";
import { useMode } from "../tierlist/useMode";
import { ItemIcon, Rune, Spells } from "./Icons";

interface Props {
  championId: number;
  catalog: Catalog | null;
}

/** Un champion en ARAM : ses seules parties, choix de fin de partie, aucun import. */
export default function ModeStats({ championId, catalog }: Props) {
  const bridge = useBridge();
  const [load, retry] = useMode(`aram:${championId}`, () => bridge.getModeChampion("aram", championId, null), () => bridge.peek?.("getModeChampion", "aram", championId, null));
  const label = t(MODE_LABEL.aram);
  const data = load.status === "ready" ? load.data : null;

  const choices = (title: string, rows: ModeChoice[], icon: (ids: number[]) => ReactNode) => (
    <section className="card cp-mode-choices">
      <h3 className="label">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">{t("modes.noChoice", { n: data!.minChoiceGames })}</p>
      ) : (
        <ul>
          {rows.slice(0, 8).map((c) => (
            <li key={c.ids.join("-")}>
              {icon(c.ids)}
              <strong>{pct(c.games ? c.wins / c.games : 0)}</strong>
              <small className="muted">{t("lens.over", { n: count(c.games) })}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <section className="cp-mode" aria-label={label}>
      {load.status === "failed" ? (
        <ModeFailure err={load.err} onRetry={retry} />
      ) : !data ? (
        <p className="apex-note" role="status">
          {t("common.loading")}
        </p>
      ) : data.matches === 0 ? (
        <p className="apex-note" role="status">
          {t("modes.pending", { mode: label })}
        </p>
      ) : (
        <>
          <p className="apex-note">
            {collected(data.matches, data.sinceMs)} {"\u00b7"} {t("modes.patch", { patch: data.patch })} <Info text={t("modes.sample")} />
          </p>
          {data.lowData && (
            <p className="page-warn" role="status">
              {t("modes.lowData", { n: count(data.games), min: data.minGames })}
            </p>
          )}
          {data.games > 0 && (
            <>
              <dl className="card cp-mode-band">
                {[
                  [t("champpage.winRate"), pct(data.wins / data.games)],
                  [t("modes.col.presence"), pct(data.presence)],
                  [t("modes.col.pentas"), count(data.pentas)],
                  [t("modes.col.games"), count(data.games)],
                ].map(([term, figure]) => (
                  <div key={term}>
                    <dt>{term}</dt>
                    <dd className="mono">{figure}</dd>
                  </div>
                ))}
              </dl>
              <p className="apex-note">
                <Info text={t("modes.itemsNote")} />
              </p>
              <div className="cp-mode-cols">
                {choices(t("modes.items"), data.finalItems, (ids) => ids.map((id) => <ItemIcon key={id} id={id} catalog={catalog} />))}
                {choices(t("modes.keystone"), data.keystones, (ids) => ids.map((id) => <Rune key={id} id={id} catalog={catalog} on />))}
                {choices(t("modes.spells"), data.spells, (ids) => <Spells ids={ids} catalog={catalog} />)}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
