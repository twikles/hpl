import Glider from "../Glider";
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
            <Glider />
      <button type="button" aria-pressed={value === null} onClick={() => onChange(null)}>
        <RoleIcon role={null} /> {allLabel}
      </button>
      {ROLE_BUTTONS.map((r) => (
        <button
          key={r.role}
          type="button"
          aria-pressed={value === r.role}
          aria-label={ROLE_LABEL[r.role]}
          title={ROLE_LABEL[r.role]}
          onClick={() => onChange(r.role)}
        >
          <RoleIcon role={r.role} /> {r.short}
        </button>
      ))}
    </div>
  );
}
