import type { Role } from "../../generated/Role";

/** Pictogrammes de voie propres à HPL : une grille 3x3, les cases allumées marquent la zone de la carte. */
const CELLS: Record<Role | "all", readonly number[]> = {
  all: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  top: [0, 1, 3],
  jungle: [1, 3, 5, 7],
  mid: [0, 4, 8],
  adc: [5, 7, 8],
  support: [4, 5, 7],
};

export default function RoleIcon({ role }: { role: Role | null }) {
  const on = CELLS[role ?? "all"];
  return (
    <svg className="role-icon" viewBox="0 0 12 12" width="14" height="14" aria-hidden="true" focusable="false">
      {Array.from({ length: 9 }, (_, i) => (
        <rect
          key={i}
          x={(i % 3) * 4 + 0.5}
          y={Math.floor(i / 3) * 4 + 0.5}
          width="3"
          height="3"
          rx="0.8"
          fill="currentColor"
          opacity={on.includes(i) ? 1 : 0.22}
        />
      ))}
    </svg>
  );
}
