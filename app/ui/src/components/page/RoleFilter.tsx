import { ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Role } from "../../generated/Role";
import RoleIcon from "../tierlist/RoleIcon";

interface Props {
  label: string;
  allLabel: string;
  value: Role | null;
  onChange(role: Role | null): void;
}

/** Filtre de voie en bloc segmenté (tier list, classements). */
export default function RoleFilter({ label, allLabel, value, onChange }: Props) {
  return (
    <div className="seg-group" role="group" aria-label={label}>
      <button type="button" aria-pressed={value === null} onClick={() => onChange(null)}>
        <RoleIcon role={null} /> {allLabel}
      </button>
      {ROLE_BUTTONS.map(({ role }) => (
        <button key={role} type="button" aria-pressed={value === role} onClick={() => onChange(role)}>
          <RoleIcon role={role} /> {ROLE_LABEL[role]}
        </button>
      ))}
    </div>
  );
}
