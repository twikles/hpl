import { tip } from "../../ui/Tips";
import { rowClick } from "./rowClick";
import SortMark from "./SortMark";
import type { Role } from "../../generated/Role";
import type { Catalog } from "../../generated/Catalog";
import { count, pct, ROLE_LABEL, toned } from "../../format";
import { t, type TKey } from "../../i18n";
import { championImage } from "../../profile-format";
import Grade from "../page/Grade";
import RoleIcon from "./RoleIcon";
import { deltaPoints } from "../home/format";
import { firstDir, type Row, type SortDir, type SortKey } from "./format";

/** `key: null` : colonne non triable. */
const COLUMNS: readonly { key: SortKey | null; label: TKey; cls: string; help?: TKey }[] = [
  { key: "rank", label: "tierlist.col.rank", cls: "c-rank" },
  { key: "champion", label: "tierlist.col.champion", cls: "c-champ" },
  { key: null, label: "page.col.lane", cls: "c-lane" },
  { key: "grade", label: "tierlist.col.grade", cls: "c-grade", help: "tierlist.gradeHelp" },
  { key: "winRate", label: "tierlist.col.winRate", cls: "c-wr" },
  { key: "pickRate", label: "tierlist.col.pickRate", cls: "c-pick" },
  { key: "games", label: "tierlist.col.games", cls: "c-games" },
];

interface Props {
  rows: Row[];
  catalog: Catalog | null;
  sort: { key: SortKey; dir: SortDir };
  onSort(key: SortKey, dir: SortDir): void;
  /** Le patch précédent existe : sinon aucun écart n'est affiché. */
  hasPrevious: boolean;
  onChampion(id: number, role: Role): void;
  /** Les lignes sont celles de l'ancien filtre. */
  busy?: boolean;
}

function Delta({ value, games }: { value: number | null | undefined; games: number }) {
  if (value == null || value === 0) return null;
  const up = value > 0;
  return (
    <span className={toned(games) ? `tl-delta ${up ? "up" : "down"}` : "tl-delta"}>
      <span className="sr-only">{up ? t("tierlist.up") : t("tierlist.down")}</span> {deltaPoints(value)}
    </span>
  );
}

export default function TierTable({ rows, catalog, sort, onSort, hasPrevious, onChampion, busy }: Props) {
  return (
    <div className="tl-box tl-scroll" aria-busy={busy || undefined}>
      <table className="tl-table">
        <caption className="sr-only">{t("tierlist.table")}</caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => {
              const key = c.key;
              if (key === null) {
                return (
                  <th key={c.label} scope="col" className={c.cls}>
                    {t(c.label)}
                  </th>
                );
              }
              const active = sort.key === key;
              return (
                <th key={key} scope="col" className={c.cls} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                  <button type="button" className="tl-sort" onClick={() => onSort(key, active ? (sort.dir === "asc" ? "desc" : "asc") : firstDir(key))}>
                    {t(c.label)}
                    <SortMark dir={active ? sort.dir : firstDir(key)} />
                  </button>
                  {c.help && (
                    <span className="tl-help" {...tip(t(c.help))} aria-label={t(c.help)} role="img" tabIndex={0}>
                      ?
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry: e, rank, name, roleShare }) => {
            const img = championImage(catalog, e.championId, "");
            return (
              // Toute la ligne ouvre la page ; le bouton du nom sert au clavier.
              <tr key={`${e.championId}-${e.role}`} className={e.offMeta ? "is-clickable off" : "is-clickable"} onClick={rowClick(() => onChampion(e.championId, e.role))}>
                <td className="c-rank">{rank}</td>
                <th scope="row" className="c-champ">
                  {img ? <img src={img} alt="" width="52" height="29" loading="lazy" decoding="async" /> : <span className="tl-noimg" aria-hidden="true" />}
                  <button type="button" className="tl-open" aria-label={t("tierlist.openChampion", { name })} onClick={() => onChampion(e.championId, e.role)}>
                    {name}
                  </button>
                  {e.offMeta && (
                    <span className="tl-off" {...tip(t("tierlist.offMetaWhy"))}>
                      <span className="sr-only">{t("tierlist.offMeta")}</span>
                    </span>
                  )}
                </th>
                <td className="c-lane">
                  <span className="tl-lane" {...tip(t("tierlist.laneShare"))}>
                    <RoleIcon role={e.role} />
                    <span className="sr-only">{ROLE_LABEL[e.role]}</span>
                    {roleShare !== null && <small>{pct(roleShare)}</small>}
                  </span>
                </td>
                <td className="c-grade">
                  <Grade grade={e.grade} />
                </td>
                <td className="c-wr">
                  <span className={e.winRate < 0.5 && toned(e.games) ? "tl-wr low" : "tl-wr"}>{pct(e.winRate)}</span>
                  {hasPrevious && <Delta value={e.winRateDelta} games={e.games} />}
                </td>
                <td className="c-pick">{pct(e.pickRate)}</td>
                <td className="c-games">{count(e.games)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
