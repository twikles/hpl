import { tip } from "../../ui/Tips";
import type { ReactNode } from "react";
import type { Catalog } from "../../generated/Catalog";
import Art from "../home/dash/Art";
import { centeredOf, portraitOf } from "../home/dash/dash-data";

interface Props {
  championId: number;
  name: string;
  catalog: Catalog | null;
  /** Rang et winrate, au-dessus de l'illustration. */
  head: ReactNode;
  /** Pastille posée sur l'illustration (« tes champions »). */
  badge?: string;
  /** Carte plus large que haute. */
  wide?: boolean;
  /** Détail en infobulle, et lu par les lecteurs d'écran : rien n'est écrit sous le champion. */
  detail: string;
  onClick(): void;
}

/** Carte illustrée d'un champion proposé, dans le langage de l'écran des bans. */
export default function ChampionCard({ championId, name, catalog, head, badge, wide, detail, onClick }: Props) {
  return (
    <button type="button" {...tip(detail)} onClick={onClick}>
      <span className="sx-pick-head">{head}</span>
      <span className="sx-adv-art">
        <span aria-hidden="true">
          <Art src={(wide ? centeredOf : portraitOf)(catalog, championId, "")} lazy />
        </span>
        {badge && <span className="sx-adv-mine">{badge}</span>}
        <span className="sx-adv-name">{name}</span>
      </span>
      <span className="sr-only">{detail}</span>
    </button>
  );
}
