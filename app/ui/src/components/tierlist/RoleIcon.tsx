import type { Role } from "../../generated/Role";
import Icon from "../Icon";

/** Pictogramme d'une voie (ou de toutes) : décoratif, le libellé est à côté. */
export default function RoleIcon({ role }: { role: Role | null }) {
  return <Icon name={role ?? "allRoles"} size={16} className="role-icon" />;
}
