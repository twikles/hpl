import { useLayoutEffect, useState } from "react";
import type { LpPoint } from "../../generated/LpPoint";
import { t, dateFormat } from "../../i18n";
import { ladder, ladderLabel, rankLabel } from "../../profile-format";

/** Repère de base, gardé tant que la largeur n'est pas mesurée. */
const BASE_W = 760;
const MIN_H = 150;
const MAX_H = 230;
const PAD = { l: 92, r: 18, t: 16, b: 28 };
const dateFmt = dateFormat({
  day: "numeric",
  month: "short",
});

interface Props {
  points: LpPoint[];
}

/** Courbe de LP solo/duo : un point par relevé, graduée par division. */
export default function LpChart({ points }: Props) {
  // Dessinée à la largeur réelle : un SVG réduit rapetisserait le texte.
  const [figure, ref] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!figure) return;
    const read = () => setWidth(figure.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(figure);
    return () => observer.disconnect();
  }, [figure]);
  if (points.length < 2) {
    return (
      <p className="lp-empty">
        {points.length === 0
          ? t("lp.none")
          : t("lp.single")}
      </p>
    );
  }
  const W = width || BASE_W;
  const H = Math.min(MAX_H, Math.max(MIN_H, Math.round((W * MAX_H) / BASE_W)));
  const values = points.map(ladder);
  const lo = Math.floor(Math.min(...values) / 100) * 100;
  const hi = Math.max(lo + 100, Math.ceil((Math.max(...values) + 1) / 100) * 100);
  const step = (hi - lo) / 100 > 6 ? 400 : 100;
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / (points.length - 1);
  const y = (v: number) => PAD.t + ((hi - v) * (H - PAD.t - PAD.b)) / (hi - lo);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - PAD.b} L${x(0).toFixed(1)},${H - PAD.b} Z`;
  const grid: number[] = [];
  for (let g = Math.ceil(lo / step) * step; g <= hi; g += step) grid.push(g);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const delta = values[values.length - 1]! - values[0]!;
  const summary = t("lp.summary", {
    from: rankLabel(first.tier, first.division),
    fromLp: first.lp,
    to: rankLabel(last.tier, last.division),
    toLp: last.lp,
    count: points.length,
  });
  return (
    <figure ref={ref} className="lp-chart">
      <div className="lp-head">
        <span className={`lp-delta mono${delta < 0 ? " down" : ""}`}>
          {delta > 0 ? "+" : delta < 0 ? "−" : "±"}
          {Math.abs(delta)} LP
        </span>
        <span className="muted mono">
          {dateFmt.format(new Date(first.at))} → {dateFmt.format(new Date(last.at))}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary}>
        <defs>
          <linearGradient id="lp-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--acc)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {grid.map((g) => (
          <g key={g} className="lp-grid">
            <line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} />
            <text x={PAD.l - 10} y={y(g) + 4} textAnchor="end">
              {ladderLabel(g)}
            </text>
          </g>
        ))}
        <path className="lp-area" d={area} fill="url(#lp-area)" />
        <path className="lp-line" d={line} pathLength={1} />
        {values.map((v, i) => {
          const p = points[i]!;
          return (
            <circle key={p.at} className="lp-dot" cx={x(i)} cy={y(v)} r={i === values.length - 1 ? 4.5 : 2.5}>
              <title>{`${rankLabel(p.tier, p.division)} · ${p.lp} LP — ${dateFmt.format(new Date(p.at))}`}</title>
            </circle>
          );
        })}
        <circle className="lp-now" cx={x(values.length - 1)} cy={y(values[values.length - 1]!)} r="10" />
      </svg>
    </figure>
  );
}
