import { useKept } from "./useKept";
import Select from "../Select";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { DuoResponse } from "../../generated/DuoResponse";
import type { Role } from "../../generated/Role";
import { t } from "../../i18n";
import { isTransient, useRetry } from "../../retry";
import { championImage, championName, profileErrorText } from "../../profile-format";
import { deltaPoints } from "../home/format";
import RoleIcon from "./RoleIcon";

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
  const champion = (id: number) => {
    const name = championName(catalog, id, "");
    const img = championImage(catalog, id, "");
    return (
      <button type="button" className="tl-open duo-champ" onClick={() => onChampion(id)}>
        {img && <img src={img} alt="" width="52" height="29" />}
        {name}
      </button>
    );
  };

  return (
    <>
      <div className="tl-bar">
        {select(t("duo.first"), first, second, setFirst)}
        <span className="muted">{t("duo.with")}</span>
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
                <th scope="col" className="c-lane">
                  {t("duo.roles")}
                </th>
                <th scope="col" className="c-champ">
                  {t("duo.pair")}
                </th>
                <th scope="col" className="c-wr">
                  {t("duo.synergy")}
                </th>
                <th scope="col" className="c-pick">
                  {t("tierlist.col.winRate")}
                </th>
                <th scope="col" className="c-games">
                  {t("tierlist.col.games")}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.pairs.map((p, i) => (
                <tr key={`${p.first}-${p.second}`}>
                  <td className="c-rank">{i + 1}</td>
                  <td className="c-lane">
                    <span className="duo-roles">
                      <RoleIcon role={shown.first} />
                      <RoleIcon role={shown.second} />
                    </span>
                  </td>
                  <th scope="row" className="c-champ">
                    {champion(p.first)}
                    {champion(p.second)}
                  </th>
                  {/* Couleur selon le signe affiché, pas selon la place. */}
                  <td className={`c-wr duo-syn${p.synergy !== null && Math.round(p.synergy * 1000) < 0 ? " down" : ""}`}>{deltaPoints(p.synergy)}</td>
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
