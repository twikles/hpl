import { t } from "../i18n";
import { tip } from "../ui/Tips";
import { fmt, LABEL, SHORT } from "../components/profile/Tiles";
import { RECENT, type MetricId, type Tile } from "../components/profile/tiles-format";

/** Des chiffres posés sur l'image : valeur, nom, écart à ta moyenne. */
export default function Figures({ tiles, ids }: { tiles: readonly Tile[]; ids: readonly MetricId[] }) {
  return (
    <dl className="figures" aria-label={t("tiles.title")}>
      {ids.map((id) => {
        const tile = tiles.find((x) => x.id === id);
        const f = fmt(id);
        const written = tile?.delta == null ? null : f.delta(tile.delta);
        const flat = written === null || !/[1-9]/.test(written);
        return (
          <div key={id}>
            <dt {...tip(t(LABEL[id]))}>{t(SHORT[id])}</dt>
            <dd>
              {tile ? f.value(tile.value) : "—"}
              {!flat && (
                <small className={tile!.delta! > 0 ? "up" : "down"} {...tip(t("tiles.vsAverage", { n: RECENT, m: tile!.priorCount }))}>
                  {written}
                  <span className="sr-only"> {t("tiles.vsAverage", { n: RECENT, m: tile!.priorCount })}</span>
                </small>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
