import { useId } from "react";
import { count, pct } from "../../format";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import { dateFormat, numberFormat, t, type TKey } from "../../i18n";

const H = 176;
const LEFT = 38;
const BOTTOM = 20;
const TOP = 14;

const dayFmt = dateFormat({ day: "2-digit", month: "2-digit", timeZone: "UTC" });
const axisFmt = numberFormat({ style: "percent", maximumFractionDigits: 1 });

interface Props {
  values: number[];
  label: string;
  /** Sous l'axe : une étiquette par point montré. */
  ticks: { at: number; text: string }[];
  /** Indices où le patch change, avec son nom. */
  marks?: { at: number; text: string }[];
  /** Largeur du dessin, proche de celle affichée : les axes gardent leur taille. */
  width?: number;
}

/** Courbe et son aplat, quatre graduations. */
export function Area({ values, label, ticks, marks = [], width: W = 320 }: Props) {
  const fill = useId();
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 0.02;
  const x = (i: number) => (values.length === 1 ? (W + LEFT) / 2 : LEFT + (i * (W - LEFT - 6)) / (values.length - 1));
  const y = (v: number) => H - BOTTOM - ((v - low) / span) * (H - BOTTOM - TOP);
  const line = values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  return (
    <svg className="fx-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".28" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map((i) => {
        const v = low + (span * i) / 3;
        return (
          <g key={i} className="fx-grid">
            <line x1={LEFT} x2={W - 6} y1={y(v)} y2={y(v)} />
            <text x={LEFT - 4} y={y(v) + 3} textAnchor="end">
              {axisFmt.format(v)}
            </text>
          </g>
        );
      })}
      {marks.map((m) => (
        <g key={m.at} className="fx-mark">
          <line x1={x(m.at)} x2={x(m.at)} y1={TOP} y2={H - BOTTOM} />
          <text x={x(m.at)} y={TOP - 4} textAnchor="middle">
            {m.text}
          </text>
        </g>
      ))}
      {values.length > 1 && <polygon points={`${x(0)},${H - BOTTOM} ${line} ${x(values.length - 1)},${H - BOTTOM}`} fill={`url(#${fill})`} />}
      <polyline points={line} />
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r="4">
          <title>{pct(v)}</title>
        </circle>
      ))}
      {ticks.map((tick) => (
        <text key={tick.at} className="fx-tick" x={x(tick.at)} y={H - 5} textAnchor={tick.at === values.length - 1 ? "end" : "middle"}>
          {tick.text}
        </text>
      ))}
    </svg>
  );
}

/** Winrate, sélection et bans jour par jour. Rien avec moins de deux jours. */
export function Daily({ details, name }: { details: ChampionDetails; name: string }) {
  const days = details.daily;
  if (days.length < 2) return null;
  const marks = days.flatMap((d, i) => (i > 0 && d.patch !== days[i - 1]!.patch ? [{ at: i, text: d.patch }] : []));
  // Au plus quatre dates, la dernière toujours.
  const step = Math.max(1, Math.ceil(days.length / 4));
  const ticks = days.flatMap((d, i) => ((days.length - 1 - i) % step === 0 ? [{ at: i, text: dayFmt.format(d.day) }] : []));
  const curve = (title: TKey, key: TKey, pick: (d: (typeof days)[number]) => number) => {
    const values = days.map(pick);
    return (
      <figure>
        <figcaption>{t(title, { name })}</figcaption>
        <Area values={values} ticks={ticks} marks={marks} label={t("champpage.curve", { name: t(key), from: pct(values[0]!), to: pct(values[values.length - 1]!) })} />
      </figure>
    );
  };
  return (
    <section className="fx-daily" aria-label={t("champpage.days")}>
      {curve("fiche.daysWin", "fiche.colWin", (d) => d.winRate)}
      {curve("fiche.daysPick", "fiche.colPick", (d) => d.pickRate)}
      {curve("fiche.daysBan", "champpage.banRate", (d) => d.banRate)}
    </section>
  );
}

export function ByDuration({ details }: { details: ChampionDetails }) {
  const points = details.byDuration;
  if (points.length < 2) return null;
  const list = points.map((p) => `${t("build.minutes", { n: p.fromMin })} ${pct(p.winRate)} (${t("champpage.games", { n: count(p.games) })})`).join(", ");
  return (
    <section className="fx-box">
      <h2>{t("fiche.overGame")}</h2>
      <Area values={points.map((p) => p.winRate)} width={220} label={`${t("champpage.byDuration")} : ${list}`} ticks={points.flatMap((p, i) => (i % 2 === 0 ? [{ at: i, text: t("fiche.minute", { n: p.fromMin }) }] : []))} />
    </section>
  );
}
