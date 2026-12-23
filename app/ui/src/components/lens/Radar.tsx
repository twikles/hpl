import type { PerformanceAxes } from "../../generated/PerformanceAxes";
import { t, type TKey } from "../../i18n";

export const AXES: readonly { key: keyof PerformanceAxes; label: TKey }[] = [
  { key: "combat", label: "dash.axis.combat" },
  { key: "farm", label: "dash.axis.farm" },
  { key: "objectives", label: "dash.axis.objectives" },
  { key: "vision", label: "dash.axis.vision" },
  { key: "survival", label: "dash.axis.survival" },
];

export type AxisValues = Record<keyof PerformanceAxes, number | null>;

const at = (i: number, r: number) => {
  const angle = (Math.PI * 2 * i) / AXES.length - Math.PI / 2;
  return `${(130 + Math.cos(angle) * r * 66).toFixed(1)},${(90 + Math.sin(angle) * r * 66).toFixed(1)}`;
};
/** Un axe sans mesure n'a pas de sommet : il n'est pas dessiné à zéro. */
const shape = (values: AxisValues) =>
  AXES.flatMap((a, i) => {
    const v = values[a.key];
    return v === null ? [] : [at(i, Math.min(100, Math.max(0, v)) / 100)];
  });

/** Dessin seul : les valeurs sont écrites à côté. */
export default function Radar({ now, before }: { now: AxisValues; before: AxisValues | null }) {
  const current = shape(now);
  const previous = before ? shape(before) : [];
  return (
    <svg className="lens-radar" viewBox="0 0 260 180" aria-hidden="true">
      {[1, 0.5].map((r) => (
        <polygon key={r} className={r === 0.5 ? "grid typical" : "grid"} points={AXES.map((_, i) => at(i, r)).join(" ")} />
      ))}
      {previous.length > 2 && <polygon className="before" points={previous.join(" ")} />}
      {current.length > 2 && <polygon className="now" points={current.join(" ")} />}
      {AXES.map((a, i) => {
        const [x = 0, y = 0] = at(i, 1.2).split(",").map(Number);
        return (
          <text key={a.key} x={x} y={y + 3} textAnchor={x > 140 ? "start" : x < 120 ? "end" : "middle"}>
            {t(a.label)}
          </text>
        );
      })}
    </svg>
  );
}
