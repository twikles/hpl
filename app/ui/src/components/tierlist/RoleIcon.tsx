import type { Role } from "../../generated/Role";
import Icon from "../Icon";

/** Icônes de poste officielles de Riot (kit développeur « Ranked Positions »). */
const POSITIONS = import.meta.glob<string>("../../assets/roles/*.png", { eager: true, query: "?url", import: "default" });

/** Pictogramme d'une voie (ou de toutes) : décoratif, le libellé est à côté. */
export default function RoleIcon({ role }: { role: Role | null }) {
  const src = role ? POSITIONS[`../../assets/roles/${role}.png`] : undefined;
  if (src) return <img className="role-icon role-pos" src={src} alt="" width={16} height={16} />;
  return <Icon name={role ?? "allRoles"} size={16} className="role-icon" />;
}
