import { rowClick } from "../tierlist/rowClick";
import SortMark from "../tierlist/SortMark";
import ClearSearch from "../tierlist/ClearSearch";
import { Fragment, useState } from "react";
import { count, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { StudioBy } from "../../generated/StudioBy";
import type { StudioResponse } from "../../generated/StudioResponse";
import type { StudioRow } from "../../generated/StudioRow";
import type { StudioUnit } from "../../generated/StudioUnit";
import type { Tier } from "../../generated/Tier";
import { t, LANG, LOCALE, numberFormat, plural } from "../../i18n";
import { championImage, championName, duration, tierFr } from "../../profile-format";
import { useScene } from "../../scene/store";
import { centeredOf } from "../home/dash/dash-data";
import EmptyBox from "../page/EmptyBox";
import type { StudioEntry } from "./metrics";
import Pic from "../Pic";

const TIERS: readonly Tier[] = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];

const fmt = (digits: number) => numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits });
const FORMATS = [fmt(0), fmt(1), fmt(2), fmt(3)] as const;

function show(unit: StudioUnit, value: number): string {
  if (unit === "percent") return pct(value);
  if (unit === "seconds") return duration(Math.round(value));
  // Les mesures rares (pentakills) ne doivent pas toutes s'écrire « 0,00 ».
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : value > 0 && value < 0.1 ? 3 : 2;
  return FORMATS[digits].format(value);
}

interface Line {
  id: string;
  championId: number | null;
  tier: Tier | null;
  name: string;
  cells: (StudioRow | undefined)[];
}

type Column = "name" | "games" | "perMinute" | "blue" | "red" | 0 | 1;
type Sort = { column: Column; dir: "asc" | "desc" };

interface Props {
  entry: StudioEntry;
  by: StudioBy;
  /** Une réponse par mesure de l'entrée. */
  data: StudioResponse[];
  query: string;
  catalog: Catalog | null;
  onChampion(id: number): void;
  onClear(): void;
  busy?: boolean;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase(LOCALE);

export default function StudioTable({ entry, by, data, query, catalog, onChampion, onClear, busy }: Props) {
  const [sort, setSort] = useState<Sort>(by === "tier" ? { column: "name", dir: "asc" } : { column: 0, dir: entry.better === "down" ? "asc" : "desc" });
  const { minGames, unit } = data[0]!;
  const pair = entry.sides !== undefined;

  const lines = new Map<string, Line>();
  data.forEach((response, side) => {
    for (const row of response.rows) {
      const id = String(row.championId ?? row.tier);
      const line = lines.get(id) ?? {
        id,
        championId: row.championId,
        tier: row.tier,
        name: row.championId !== null ? championName(catalog, row.championId, "") : row.tier ? tierFr(row.tier) : t("common.unknown"),
        cells: data.map(() => undefined),
      };
      line.cells[side] = row;
      lines.set(id, line);
    }
  });

  const enough = (row: StudioRow | undefined): row is StudioRow => row !== undefined && row.games >= minGames;
  const kept = [...lines.values()].filter((l) => l.cells.some(enough));
  const hidden = lines.size - kept.length;
  const perMinute = !pair && kept.some((l) => l.cells[0]?.perMinute != null);
  // Les deux côtés de la carte, quand le serveur les connaît.
  const sided = !pair && kept.some((l) => l.cells[0]?.blue || l.cells[0]?.red);
  const sideOf = (l: Line, side: "blue" | "red") => {
    const found = l.cells[0]?.[side];
    return found && found.games >= minGames ? found : undefined;
  };

  const keyOf = (l: Line): number | null => {
    if (sort.column === "name") return l.tier ? TIERS.indexOf(l.tier) : null;
    if (sort.column === "games") return Math.max(...l.cells.map((c) => c?.games ?? 0));
    if (sort.column === "perMinute") return l.cells[0]?.perMinute ?? null;
    if (sort.column === "blue" || sort.column === "red") return sideOf(l, sort.column)?.value ?? null;
    const cell = l.cells[sort.column];
    return enough(cell) ? cell.value : null;
  };
  const sorted = [...kept].sort((a, b) => {
    const [x, y] = [keyOf(a), keyOf(b)];
    const sign = sort.dir === "asc" ? 1 : -1;
    // Sans valeur : à la fin, quel que soit le sens.
    if (x === null || y === null) return x === y ? sign * a.name.localeCompare(b.name, LANG) : x === null ? 1 : -1;
    return sign * (x - y) || a.name.localeCompare(b.name, LANG);
  });
  const needle = by === "champion" ? fold(query.trim()) : "";
  // La place est celle du tableau entier : la recherche ne la change pas.
  const shown = sorted.map((line, i) => ({ line, place: i + 1 })).filter(({ line }) => !needle || fold(line.name).includes(needle));
  const top = data.map((_, side) => Math.max(0, ...kept.map((l) => (enough(l.cells[side]) ? l.cells[side]!.value : 0))));
  // Deux barres d'une paire se comparent : même échelle.
  const scale = (side: number) => (pair ? Math.max(...top) : top[side]!) || 1;

  const header = (column: Column, label: string, cls?: string) => (
    <th scope="col" className={cls} aria-sort={sort.column === column ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="tl-sort"
        onClick={() => setSort({ column, dir: sort.column === column ? (sort.dir === "asc" ? "desc" : "asc") : column === "name" ? "asc" : "desc" })}
      >
        {label}
        <SortMark dir={sort.column === column ? sort.dir : column === "name" ? "asc" : "desc"} />
      </button>
    </th>
  );

  const note = hidden > 0 && (
    <p className="sr-only">{t(plural(hidden) ? "studio.hidden" : "studio.hiddenOne", { n: count(hidden), min: count(minGames) })}</p>
  );

  // Le champion en tête (ou survolé) porte la scène de droite.
  const [at, setAt] = useState<string | null>(null);
  const star = by === "champion" ? (shown.find((s) => s.line.id === at) ?? shown[0]) : undefined;
  const starId = star?.line.championId ?? null;
  useScene(starId === null ? null : centeredOf(catalog, starId, ""), starId === null ? "veil" : "right", at === null ? 0 : 110);

  if (kept.length === 0) {
    return (
      <>
        {note}
        <EmptyBox>
          <p role="status">{t(lines.size === 0 ? "studio.pending" : "studio.allHidden")}</p>
        </EmptyBox>
      </>
    );
  }

  return (
    <>
      {note}
      {shown.length === 0 ? (
        <EmptyBox actions={<ClearSearch onClear={onClear} />}>
          <p role="status">{t("tierlist.noMatch")}</p>
        </EmptyBox>
      ) : (
        <div className={star ? "studio-split" : undefined}>
        <div className="studio-box" aria-busy={busy || undefined} onMouseLeave={() => setAt(null)}>
          <table>
            <caption className="sr-only">{t(entry.label)}</caption>
            <thead>
              <tr>
                {by === "champion" && (
                  <th scope="col" className="num">
                    {t("tierlist.col.rank")}
                  </th>
                )}
                {by === "champion" ? <th scope="col">{t("tierlist.col.champion")}</th> : header("name", t("studio.byTier"))}
                {entry.sides ? (
                  entry.sides.map((side, i) => <Fragment key={side}>{header(i as 0 | 1, t(side))}</Fragment>)
                ) : (
                  <>
                    {header(0, t("studio.value"))}
                    {sided && header("blue", t("studio.side.blue"), "num")}
                    {sided && header("red", t("studio.side.red"), "num")}
                    {perMinute && header("perMinute", t("studio.perMinute"), "num")}
                    {header("games", t("tierlist.col.games"), "num")}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ line, place }) => {
                const img = line.championId !== null ? championImage(catalog, line.championId, "") : undefined;
                return (
                  <tr
                    key={line.id}
                    onMouseEnter={() => setAt(line.id)}
                    onFocus={() => setAt(line.id)}
                    className={line.championId !== null ? "is-clickable" : undefined}
                    onClick={line.championId !== null ? rowClick(() => onChampion(line.championId!)) : undefined}
                  >
                    {by === "champion" && <td className="num">{place}</td>}
                    <th scope="row">
                      {line.championId !== null ? (
                        <button type="button" className="studio-open" aria-label={t("tierlist.openChampion", { name: line.name })} onClick={() => onChampion(line.championId!)}>
                          <Pic src={img} width="22" height="22" />
                          {line.name}
                        </button>
                      ) : (
                        line.name
                      )}
                    </th>
                    {line.cells.map((cell, side) => (
                      <td key={side}>
                        {enough(cell) ? (
                          <span className="studio-cell">
                            <strong>{show(unit, cell.value)}</strong>
                            {pair && <small>{t("lens.over", { n: count(cell.games) })}</small>}
                            <span className="studio-bar" aria-hidden="true">
                              <span style={{ width: `${(cell.value / scale(side)) * 100}%` }} />
                            </span>
                          </span>
                        ) : (
                          <small>{t("souls.under", { n: count(minGames) })}</small>
                        )}
                      </td>
                    ))}
                    {sided && (["blue", "red"] as const).map((side) => <td key={side} className="num">{sideOf(line, side) ? show(unit, sideOf(line, side)!.value) : "\u2014"}</td>)}
                    {!pair && perMinute && <td className="num">{line.cells[0]?.perMinute != null ? show("count", line.cells[0].perMinute) : "\u2014"}</td>}
                    {!pair && <td className="num">{count(line.cells[0]!.games)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {star && (
          // Redit le tableau en grand : muet pour les lecteurs d'écran.
          <aside className="star" aria-hidden="true">
            <div>
              <p className="star-lane">
                {t(entry.label)} <span>{t("studio.place", { n: star.place, total: kept.length })}</span>
              </p>
              <h2>{star.line.name}</h2>
              <dl className="figures">
                {star.line.cells.map((cell, side) => (
                  <div key={side}>
                    <dt>{entry.sides ? t(entry.sides[side]!) : t("studio.average")}</dt>
                    <dd>{enough(cell) ? show(unit, cell.value) : "\u2014"}</dd>
                  </div>
                ))}
                <div>
                  <dt>{t("tierlist.col.games")}</dt>
                  <dd>{count(Math.max(...star.line.cells.map((c) => c?.games ?? 0)))}</dd>
                </div>
              </dl>
            </div>
          </aside>
        )}
        </div>
      )}
    </>
  );
}
