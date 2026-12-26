import type { ReactNode } from "react";
import { t } from "../../i18n";

export interface Cell {
  /** `null` : inconnu, montré par un tiret. */
  value: number | null;
  text: ReactNode;
  note?: string;
}

export interface CompareRow {
  id: string;
  label: string;
  cells: [Cell, Cell];
  /** Sens du meilleur chiffre ; absent : les deux ne se classent pas. */
  better?: "high" | "low";
}

const best = ({ cells: [a, b], better }: CompareRow): number => {
  if (!better || a.value === null || b.value === null || a.value === b.value) return -1;
  // Écrits pareil, ils se valent : pas de gagnant à la troisième décimale.
  if (typeof a.text === "string" && a.text === b.text) return -1;
  return a.value > b.value === (better === "high") ? 0 : 1;
};

/** Part de chaque côté, pour la barre ; `null` si les deux ne se mesurent pas. */
const shares = ({ cells: [a, b] }: CompareRow): [number, number] | null => {
  const top = Math.max(a.value ?? 0, b.value ?? 0);
  return a.value === null || b.value === null || top <= 0 ? null : [a.value / top, b.value / top];
};

/** En miroir : un côté à gauche, l'autre à droite, la mesure au milieu. Le meilleur chiffre est coloré et dit en toutes lettres. */
export default function CompareTable({ label, names, rows }: { label: string; names: [string, string]; rows: CompareRow[] }) {
  return (
    <section className="cmp-card">
      <h2>{label}</h2>
      <table className="cmp-table" role="table" aria-label={label}>
        <thead role="rowgroup" className="sr-only">
          <tr role="row">
            <td role="cell" />
            <th role="columnheader" scope="col">{names[0]}</th>
            <th role="columnheader" scope="col">{names[1]}</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((r) => {
            const part = shares(r);
            return (
              <tr key={r.id} role="row">
                <th role="rowheader" scope="row">{r.label}</th>
                {r.cells.map((c, i) => (
                  <td key={i} role="cell" className={best(r) === i ? "cmp-best" : undefined}>
                    <span>
                      {c.value === null && !c.text ? "—" : c.text}
                      {best(r) === i && <span className="sr-only"> {t("compare.best")}</span>}
                    </span>
                    {c.note && <small>{c.note}</small>}
                    {part && (
                      <i aria-hidden="true">
                        <i style={{ width: `${part[i]! * 100}%` }} />
                      </i>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
