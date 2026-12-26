import { nameOr, pct0 as pct } from "../../format";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import { extraItems } from "../../scene/extras";
import { ItemIcon } from "../champion/Icons";

/** Autres objets montrés, les plus pris d'abord. */
const MOST = 18;

interface Props {
  state: AppState;
  stats: ChampionStats;
  details: ChampionDetails | null;
  catalog: Catalog | null;
}

/** Les objets finis hors du build affiché et leur part des parties. */
export default function Loadout({ state: { labels }, stats, details, catalog }: Props) {
  const items = extraItems(stats, details).slice(0, MOST);
  if (items.length === 0) return <p className="muted">{t("champpage.noBuild")}</p>;
  // Les icônes de la partie (libellés) d'abord : le catalogue peut ne pas être encore là.
  const known = {
    ...catalog,
    itemNames: { ...catalog?.itemNames, ...labels?.itemNames },
    itemIcons: { ...catalog?.itemIcons, ...labels?.itemIcons },
  } as Catalog;
  return (
    <ul className="sx-others" aria-label={t("draft.items")}>
      {items.map(({ id, share }) => (
        <li key={id}>
          <ItemIcon id={id} catalog={known} />
          <span className="sr-only">{nameOr(known.itemNames, id)}</span>
          {share !== null && <small>{pct(share)}</small>}
        </li>
      ))}
    </ul>
  );
}
