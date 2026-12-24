import Info from "../page/Info";
import { useKept } from "./useKept";
import { rowClick } from "./rowClick";
import SortMark from "./SortMark";
import ClearSearch from "./ClearSearch";
import { useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { GameMode } from "../../generated/GameMode";
import type { ModeChampion } from "../../generated/ModeChampion";
import type { Role } from "../../generated/Role";
import { t, LOCALE } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import EmptyBox from "../page/EmptyBox";
import ModeFailure from "./ModeFailure";
import { collected, MODE_LABEL } from "./mode-format";
import { useMode } from "./useMode";

type Key = "games" | "winRate" | "presence" | "pentas";
const value: Record<Key, (c: ModeChampion) => number> = {
  games: (c) => c.games,
  winRate: (c) => (c.games ? c.wins / c.games : 0),
  presence: (c) => c.presence,
  pentas: (c) => c.pentas,
};

interface Props {
  mode: GameMode;
  role: Role | null;
  query: string;
  catalog: Catalog | null;
  onChampion(id: number): void;
  onClear(): void;
}

/** Tier list d'une file à part : ses seules parties, sans note ni rang. */
export default function ModeTab({ mode, role, query, catalog, onChampion, onClear }: Props) {
  const bridge = useBridge();
  const [load, retry] = useMode(`${mode}:${role}`, () => bridge.getModeTierList(mode, role), () => bridge.peek?.("getModeTierList", mode, role));
  // Sans tri choisi : l'ordre du serveur.
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 } | null>(null);
  const kept = useKept(load.status === "ready" ? { data: load.data, role } : undefined, load.status === "loading");
  if (load.status === "failed") return <ModeFailure err={load.err} onRetry={retry} />;
  // Un « pas encore de données » ne vaut que pour la demande qui l'a donné.
  if (!kept || (load.status === "loading" && kept.data.champions.length === 0)) {
    return (
      <p className="apex-note" role="status">
        {t("common.loading")}
      </p>
    );
  }
  const { data, role: shownRole } = kept;
  const busy = load.status === "loading";
  const name = (id: number) => championName(catalog, id, "");
  const label = t(MODE_LABEL[mode]);
  const needle = query.trim().toLocaleLowerCase(LOCALE);
  const found = data.champions.filter((c) => !needle || name(c.championId).toLocaleLowerCase(LOCALE).includes(needle));
  const rows = sort ? [...found].sort((a, b) => sort.dir * (value[sort.key](a) - value[sort.key](b))) : found;
  const head = (key: Key, text: string) => (
    <th scope="col" className="num" aria-sort={sort?.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="mode-sort" onClick={() => setSort({ key, dir: sort?.key === key && sort.dir === -1 ? 1 : -1 })}>
        {text}
        <SortMark dir={sort?.key === key && sort.dir === 1 ? "asc" : "desc"} />
      </button>
    </th>
  );
  return (
    <>
      {data.matches > 0 && (
        <p className="apex-note" role="status">
          {shownRole ? t("modes.wholeQueue", { text: collected(data.matches, data.sinceMs) }) : collected(data.matches, data.sinceMs)} {"\u00b7"} {t("modes.patch", { patch: data.patch })} <Info text={t("modes.sample")} />
        </p>
      )}
      {data.matches === 0 ? (
        <EmptyBox>
          <p role="status">{t("modes.pending", { mode: label })}</p>
        </EmptyBox>
      ) : data.champions.length === 0 ? (
        <EmptyBox>
          <p role="status">
            {shownRole
              ? t("modes.pendingRole", { mode: `${label} ${ROLE_LABEL[shownRole]}`, min: data.minGames })
              : t("modes.pendingChampions", { mode: label, n: count(data.matches), min: data.minGames })}
          </p>
        </EmptyBox>
      ) : rows.length === 0 ? (
        <EmptyBox actions={<ClearSearch onClear={onClear} />}>
          <p role="status">{t("tierlist.noMatch")}</p>
        </EmptyBox>
      ) : (
        <div className="apex-box" aria-busy={busy || undefined}>
          <table className="apex-table" aria-label={t("modes.table", { mode: shownRole ? `${label} ${ROLE_LABEL[shownRole]}` : label })}>
            <thead>
              <tr>
                <th scope="col">{t("tierlist.col.champion")}</th>
                {head("winRate", t("ladder.col.winRate"))}
                {head("presence", t("modes.col.presence"))}
                {head("pentas", t("modes.col.pentas"))}
                {head("games", t("modes.col.games"))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const img = championImage(catalog, c.championId, "");
                return (
                  <tr key={c.championId} className="is-clickable" onClick={rowClick(() => onChampion(c.championId))}>
                    <th scope="row">
                      <button type="button" className="tl-open apex-champ" aria-label={t("tierlist.openChampion", { name: name(c.championId) })} onClick={() => onChampion(c.championId)}>
                        {img && <img src={img} alt="" width="22" height="22" loading="lazy" decoding="async" />}
                        {name(c.championId)}
                      </button>
                    </th>
                    <td className="num">
                      <strong>{pct(value.winRate(c))}</strong>
                      <small className="muted">{t("lens.over", { n: count(c.games) })}</small>
                    </td>
                    <td className="num mono">{pct(c.presence)}</td>
                    <td className="num mono">{count(c.pentas)}</td>
                    <td className="num mono">{count(c.games)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
