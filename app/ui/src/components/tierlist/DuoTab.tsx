import { useKept } from "./useKept";
import Select from "../Select";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { DuoResponse } from "../../generated/DuoResponse";
import type { Role } from "../../generated/Role";
import { t, type TKey } from "../../i18n";
import { isTransient, useRetry } from "../../retry";
import { championImage, championName, profileErrorText } from "../../profile-format";
import { deltaPoints } from "../home/format";
import RoleIcon from "./RoleIcon";
import SortMark from "./SortMark";
import Pic from "../Pic";

type SortKey = "synergy" | "winRate" | "games";

interface Props {
  tier: string;
  max: string | null;
  patch: string | null;
  catalog: Catalog | null;
  onChampion(id: number): void;
}

/** Paires de champions alliés sur deux rôles, calculées par le serveur sur ses parties. */
export default function DuoTab({ tier, max, patch, catalog, onChampion }: Props) {
  const bridge = useBridge();
  const [first, setFirst] = useState<Role>("mid");
  const [second, setSecond] = useState<Role>("jungle");
  const [data, setData] = useState<DuoResponse | null | undefined>(undefined);
  // Serveur injoignable : ce n'est pas « pas assez de paires ».
  const [error, setError] = useState<unknown>(null);
  const [tick, retry] = useRetry(isTransient(error) ? "transient" : data === undefined ? "pending" : "done");

  useEffect(() => {
    let alive = true;
    const kept = bridge.peek?.("getDuo", first, second, tier, max, patch);
    setData(kept);
    setError(null);
    bridge
      .getDuo(first, second, tier, max, patch)
      .then((d) => alive && setData(d))
      .catch((err: unknown) => {
        console.error("get_duo", err);
        if (!alive) return;
        if (kept && isTransient(err)) return;
        setError(err);
        setData(null);
      });
    return () => {
      alive = false;
    };
  }, [bridge, first, second, tier, max, patch, tick]);

  // Seul un tableau rempli reste pendant la demande suivante : un « vide » ou une panne ne vaut que pour la sienne.
  const kept = useKept(data?.pairs.length ? data : undefined, data === undefined);
  const shown = data === undefined ? kept : data;
  const busy = data === undefined && shown !== undefined;

  const select = (label: string, value: Role, other: Role, onChange: (r: Role) => void) => (
    <div className="tl-select">
      <Select<Role>
        label={label}
        value={value}
        onChange={onChange}
        options={ROLE_BUTTONS.map((r) => ({ value: r.role, label: ROLE_LABEL[r.role], icon: <RoleIcon role={r.role} />, disabled: r.role === other }))}
      />
    </div>
  );
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "synergy", dir: "desc" });
  const pairs = [...(shown?.pairs ?? [])].sort((a, b) => (sort.dir === "desc" ? 1 : -1) * (b[sort.key] - a[sort.key]) || b.games - a.games);
  const head = (key: SortKey, cls: string, label: TKey) => {
    const active = sort.key === key;
    const dir = active ? sort.dir : "desc";
    return (
      <th scope="col" className={cls} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="tl-sort" onClick={() => setSort({ key, dir: active && dir === "desc" ? "asc" : "desc" })}>
          {t(label)}
          <SortMark dir={dir} />
        </button>
      </th>
    );
  };
  const champion = (id: number) => {
    const name = championName(catalog, id, "");
    const img = championImage(catalog, id, "");
    return (
      <button type="button" className="tl-open duo-champ" onClick={() => onChampion(id)}>
        <Pic src={img} width="52" height="29" />
        {name}
      </button>
    );
  };

  return (
    <>
      <div className="tl-bar">
        {select(t("duo.first"), first, second, setFirst)}
        {select(t("duo.second"), second, first, setSecond)}
      </div>
      {shown === undefined ? (
        <p className="tl-state" role="status">
          {t("duo.loading")}
        </p>
      ) : isTransient(error) ? (
        <div className="tl-state">
          <p role="alert">{profileErrorText(error)}</p>
          <button type="button" className="seg" onClick={retry}>
            {t("common.retry")}
          </button>
        </div>
      ) : !shown || shown.pairs.length === 0 ? (
        <p className="tl-state" role="status">
          {t("duo.empty")}
        </p>
      ) : (
        <div className="tl-box tl-scroll" aria-busy={busy || undefined}>
          <table className="tl-table duo">
            <caption className="sr-only">{t("duo.table")}</caption>
            <thead>
              <tr>
                <th scope="col" className="c-rank">
                  {t("tierlist.col.rank")}
                </th>
                <th scope="col" className="c-champ">
                  {t("duo.pair")}
                </th>
                {head("synergy", "c-wr", "duo.synergy")}
                {head("winRate", "c-pick", "tierlist.col.winRate")}
                {head("games", "c-games", "tierlist.col.games")}
              </tr>
            </thead>
            <tbody>
              {pairs.map((p, i) => (
                <tr key={`${p.first}-${p.second}`}>
                  <td className="c-rank">{i + 1}</td>
                  <th scope="row" className="c-champ">
                    {champion(p.first)}
                    {champion(p.second)}
                  </th>
                  {/* Couleur selon le signe affiché, pas selon la place. */}
                  <td className={`c-wr duo-syn${deltaPoints(p.synergy).startsWith("\u2212") ? " down" : ""}`}>{deltaPoints(p.synergy)}</td>
                  <td className="c-pick">{pct(p.winRate)}</td>
                  <td className="c-games">{count(p.games)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
