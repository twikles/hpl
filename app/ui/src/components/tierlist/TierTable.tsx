import type { Catalog } from "../../generated/Catalog";
import { count, pct, ROLE_LABEL } from "../../format";
import { t, type TKey } from "../../i18n";
import { championImage } from "../../profile-format";
import Grade from "../page/Grade";
import RoleIcon from "./RoleIcon";
import { deltaPoints } from "../home/format";
import { firstDir, type Row, type SortDir, type SortKey } from "./format";

/** `key: null` : colonne non triable. */
const COLUMNS: readonly { key: SortKey | null; label: TKey; num?: boolean }[] = [
  { key: "rank", label: "tierlist.col.rank", num: true },
  { key: "champion", label: "tierlist.col.champion" },
  { key: null, label: "page.col.lane" },
  { key: "grade", label: "tierlist.col.grade" },
  { key: "winRate", label: "tierlist.col.winRate", num: true },
  { key: "pickRate", label: "tierlist.col.pickRate", num: true },
  { key: "banRate", label: "tierlist.col.banRate", num: true },
  { key: "games", label: "tierlist.col.games", num: true },
];

interface Props {
  rows: Row[];
  catalog: Catalog | null;
  sort: { key: SortKey; dir: SortDir };
  onSort(key: SortKey, dir: SortDir): void;
  /** Le patch précédent existe : sinon aucun écart n'est affiché. */
  hasPrevious: boolean;
  onChampion(id: number): void;
}

function Delta({ value }: { value: number | null | undefined }) {
  if (value == null || value === 0) return null;
  const up = value > 0;
  return (
    <span className={`tl-delta ${up ? "up" : "down"}`}>
      <span aria-hidden="true">{up ? "\u25b2" : "\u25bc"}</span>
      <span className="sr-only">{up ? t("tierlist.up") : t("tierlist.down")}</span> {deltaPoints(value)}
    </span>
  );
}

export default function TierTable({ rows, catalog, sort, onSort, hasPrevious, onChampion }: Props) {
  return (
    <div className="table-box tl-scroll">
      <table className="tl-table">
        <caption className="sr-only">{t("tierlist.table")}</caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => {
              const cls = c.num ? "num" : undefined;
              const key = c.key;
              if (key === null) {
                return (
                  <th key={c.label} scope="col" className={cls}>
                    {t(c.label)}
                  </th>
                );
              }
              const active = sort.key === key;
              return (
                <th
                  key={key}
                  scope="col"
                  className={cls}
                  aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button
                    type="button"
                    className="tl-sort"
                    onClick={() => onSort(key, active ? (sort.dir === "asc" ? "desc" : "asc") : firstDir(key))}
                  >
                    {t(c.label)}
                    <span aria-hidden="true">{active ? (sort.dir === "asc" ? " \u2191" : " \u2193") : ""}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry: e, rank, name, roleShare }) => {
            const img = championImage(catalog, e.championId, "");
            return (
              <tr key={`${e.championId}-${e.role}`}>
                <td className="num mono muted">{rank}</td>
                <th scope="row" className="tl-champ">
                  {img ? <img src={img} alt="" width="44" height="30" /> : <span className="tl-noimg" aria-hidden="true" />}
                  <button type="button" className="tl-name tl-open" aria-label={t("tierlist.openChampion", { name })} onClick={() => onChampion(e.championId)}>
                    {name}
                  </button>
                </th>
                <td>
                  <span className="tl-lane" title={t("tierlist.laneShare")}>
                    <RoleIcon role={e.role} />
                    <span>{ROLE_LABEL[e.role]}</span>
                    {roleShare !== null && <span className="muted">{pct(roleShare)}</span>}
                  </span>
                </td>
                <td>
                  <Grade grade={e.grade} />
                </td>
                <td className="num mono">
                  <span className={e.winRate < 0.5 ? "tl-wr low" : "tl-wr"}>{pct(e.winRate)}</span>
                  {hasPrevious && <Delta value={e.winRateDelta} />}
                </td>
                <td className="num mono">{pct(e.pickRate)}</td>
                <td className="num mono">{pct(e.banRate)}</td>
                <td className="num mono muted">{count(e.games)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
