import { tip } from "../../ui/Tips";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import { championImage, championName } from "../../profile-format";
import GameIcon from "../GameIcon";

/** Champions les plus joués, en vignettes nommées. */
export default function ChampRow({ ids, catalog }: { ids: readonly number[]; catalog: Catalog | null }) {
  if (ids.length === 0) return null;
  return (
    <span className="champ-row">
      {ids.slice(0, 4).map((id) => {
        const name = championName(catalog, id, "");
        return (
          <span key={id} {...tip(name)}>
            <GameIcon src={championImage(catalog, id, "")} fallback={<span aria-hidden="true">{initials(name)}</span>} />
            <span className="sr-only">{name}</span>
          </span>
        );
      })}
    </span>
  );
}
