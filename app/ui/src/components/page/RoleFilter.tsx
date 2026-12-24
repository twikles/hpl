import Glider from "../Glider";
import { tip } from "../../ui/Tips";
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
      {ROLE_BUTTONS.map(({ role, short }) => {
        // Le nom accessible commence par le texte visible (commande vocale) : « JGL (Jungle) ».
        const full = ROLE_LABEL[role];
        const name = full.toLowerCase().startsWith(short.toLowerCase()) ? full : `${short} (${full})`;
        return (
        <button key={role} type="button" aria-pressed={value === role} aria-label={name} {...tip(full)} onClick={() => onChange(role)}>
          <RoleIcon role={role} /> {short}
        </button>
        );
      })}
    </div>
  );
}
