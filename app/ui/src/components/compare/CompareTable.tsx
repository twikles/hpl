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
  return a.value > b.value === (better === "high") ? 0 : 1;
};

/** Deux colonnes côte à côte ; le meilleur chiffre est en gras et dit en toutes lettres. */
export default function CompareTable({ label, names, rows }: { label: string; names: [string, string]; rows: CompareRow[] }) {
  return (
    <section className="card cmp-card">
      <h2 className="label">{label}</h2>
      <table className="cmp-table" aria-label={label}>
        <thead>
          <tr>
            <td />
            <th scope="col">{names[0]}</th>
            <th scope="col">{names[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              {r.cells.map((c, i) => (
                <td key={i} className={best(r) === i ? "cmp-best" : undefined}>
                  {c.value === null && !c.text ? "—" : c.text}
                  {best(r) === i && <span className="sr-only"> {t("compare.best")}</span>}
                  {c.note && <small>{c.note}</small>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
