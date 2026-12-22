import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { DuoResponse } from "../../generated/DuoResponse";
import type { Role } from "../../generated/Role";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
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

  useEffect(() => {
    let alive = true;
    setData(undefined);
    bridge
      .getDuo(first, second, tier, max, patch)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [bridge, first, second, tier, max, patch]);

  const select = (label: string, value: Role, other: Role, onChange: (r: Role) => void) => (
    <label className="tl-select">
      <RoleIcon role={value} />
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as Role)}>
        {ROLE_BUTTONS.map((r) => (
          <option key={r.role} value={r.role} disabled={r.role === other}>
            {ROLE_LABEL[r.role]}
          </option>
        ))}
      </select>
    </label>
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
      {data === undefined ? (
        <p className="tl-state" role="status">
          {t("duo.loading")}
        </p>
      ) : !data || data.pairs.length === 0 ? (
        <p className="tl-state" role="status">
          {t("duo.empty")}
        </p>
      ) : (
        <div className="tl-box tl-scroll">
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
              {data.pairs.map((p, i) => (
                <tr key={`${p.first}-${p.second}`}>
                  <td className="c-rank">{i + 1}</td>
                  <td className="c-lane">
                    <span className="duo-roles">
                      <RoleIcon role={data.first} />
                      <RoleIcon role={data.second} />
                    </span>
                  </td>
                  <th scope="row" className="c-champ">
                    {champion(p.first)}
                    {champion(p.second)}
                  </th>
                  <td className={`c-wr duo-syn${i === 0 ? " top" : ""}`}>{deltaPoints(p.synergy)}</td>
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
