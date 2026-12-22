import { count, pct } from "../../format";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import { t, type TKey } from "../../i18n";

const W = 290;
const H = 96;

/** Courbe simple ; `marks` : indices où le patch change. */
export function Line({ values, label, marks = [] }: { values: number[]; label: string; marks?: number[] }) {
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const x = (i: number) => (values.length === 1 ? W / 2 : 4 + (i * (W - 8)) / (values.length - 1));
  const y = (v: number) => H - 8 - ((v - min) / span) * (H - 20);
  return (
    <svg className="cp-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {marks.map((i) => (
        <line key={i} x1={x(i)} x2={x(i)} y1="4" y2={H - 4} className="cp-mark" />
      ))}
      <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r="2.2">
          <title>{pct(v)}</title>
        </circle>
      ))}
    </svg>
  );
}

/** Winrate, sélection et bans jour par jour. Rien avec moins de deux jours. */
export function Daily({ details }: { details: ChampionDetails }) {
  const days = details.daily;
  if (days.length < 2) return null;
  const marks = days.flatMap((d, i) => (i > 0 && d.patch !== days[i - 1]!.patch ? [i] : []));
  const curve = (key: TKey, pick: (d: (typeof days)[number]) => number) => {
    const values = days.map(pick);
    const last = values[values.length - 1]!;
    return (
      <figure>
        <figcaption>
          {t(key)} <strong>{pct(last)}</strong> <small className="muted">{t("champpage.lastDay")}</small>
        </figcaption>
        <Line values={values} marks={marks} label={t("champpage.curve", { name: t(key), from: pct(values[0]!), to: pct(last) })} />
      </figure>
    );
  };
  return (
    <section className="cp-curves" aria-label={t("champpage.days")}>
      <h2>{t("champpage.days")}</h2>
      <div>
        {curve("champpage.winRate", (d) => d.winRate)}
        {curve("champpage.pickRate", (d) => d.pickRate)}
        {curve("champpage.banRate", (d) => d.banRate)}
      </div>
      {marks.length > 0 && <p className="muted">{t("champpage.patchMark", { patch: days[marks[marks.length - 1]!]!.patch })}</p>}
    </section>
  );
}

export function ByDuration({ details }: { details: ChampionDetails }) {
  const points = details.byDuration;
  if (points.length < 2) return null;
  const list = points.map((p) => `${t("build.minutes", { n: p.fromMin })} ${pct(p.winRate)} (${t("champpage.games", { n: count(p.games) })})`).join(", ");
  return (
    <section className="cp-box">
      <h2>{t("champpage.byDuration")}</h2>
      <Line values={points.map((p) => p.winRate)} label={`${t("champpage.byDuration")} : ${list}`} />
      <p className="cp-axis" aria-hidden="true">
        {points.map((p) => (
          <span key={p.fromMin}>{p.fromMin}</span>
        ))}
      </p>
    </section>
  );
}
