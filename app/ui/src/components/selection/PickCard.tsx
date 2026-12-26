import type { Catalog } from "../../generated/Catalog";
import { tip } from "../../ui/Tips";
import Art from "../home/dash/Art";
import { centeredOf } from "../home/dash/dash-data";

interface Props {
  championId: number;
  name: string;
  catalog: Catalog | null;
  /** Le seul chiffre de la carte ; le titre du groupe dit ce qu'il mesure. */
  value: string;
  badge?: string;
  /** Trop peu de parties pour donner du poids au chiffre. */
  thin?: boolean;
  detail: string;
  onClick(): void;
}

/** Un champion proposé : son image, son nom, un chiffre. */
export default function PickCard({ championId, name, catalog, value, badge, thin, detail, onClick }: Props) {
  return (
    <button type="button" className="pk-card" {...tip(detail)} onClick={onClick}>
      <Art src={centeredOf(catalog, championId, "")} lazy />
      {badge && <em>{badge}</em>}
      <strong>{name}</strong>
      <b className={thin ? "thin" : undefined}>{value}</b>
      <span className="sr-only">{detail}</span>
    </button>
  );
}
