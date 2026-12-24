import Info from "../page/Info";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { numberFormat, t, type TKey } from "../../i18n";
import type { OpenMatch } from "./match-data";

const W = 760;
const H = 150;
const PAD = 8;
/** Minutes écrites sous la courbe, en plus de la fin. */
const MARKS = [10, 15] as const;
const numbers = numberFormat({ maximumFractionDigits: 0, signDisplay: "exceptZero" });
/** Avec le vrai signe moins, comme les LP. */
export const signed = (v: number) => numbers.format(v).replace("-", "\u2212");

/** Écart de l'équipe du joueur sur l'autre, minute par minute. */
export function lead(series: readonly (readonly number[])[], mine: readonly boolean[]): number[] {
  const minutes = Math.min(...series.map((s) => s.length));
  return Array.from({ length: Number.isFinite(minutes) ? minutes : 0 }, (_, m) => series.reduce((sum, s, i) => sum + (mine[i] ? s[m]! : -s[m]!), 0));
}

/** `recap` : les chiffres à 10, 15 min et à la fin, écrits sous la courbe. */
export function Curve({ values, title, recap = false }: { values: number[]; title: TKey; recap?: boolean }) {
  const reach = Math.max(1, ...values.map(Math.abs));
  const step = (W - 2 * PAD) / (values.length - 1);
  const x = (i: number) => PAD + i * step;
  const y = (v: number) => H / 2 - (v / reach) * (H / 2 - PAD);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(values.length - 1).toFixed(1)},${H / 2} L${x(0)},${H / 2} Z`;
  const figures = [
    ...MARKS.filter((m) => m < values.length - 1).map((m) => [t("curves.at", { n: m }), values[m]!] as const),
    [t("curves.end"), values[values.length - 1]!] as const,
  ];
  const id = `gd-curve-${title.replace(".", "-")}`;
  return (
    <figure className="gd-curve">
      <figcaption className="label">{t(title)}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${t(title)}. ${figures.map(([at, v]) => `${at} : ${signed(v)}`).join(", ")}`}>
        {/* Au-dessus de zéro : devant (accent) ; en dessous : derrière (rouge). */}
        <clipPath id={`${id}-up`}>
          <rect width={W} height={H / 2} />
        </clipPath>
        <clipPath id={`${id}-down`}>
          <rect y={H / 2} width={W} height={H / 2} />
        </clipPath>
        {(["up", "down"] as const).map((side) => (
          <g key={side} className={side} clipPath={`url(#${id}-${side})`}>
            <path className="gd-curve-area" d={area} />
            <path className="gd-curve-line" d={line} />
          </g>
        ))}
        <line className="gd-curve-zero" x1={PAD} x2={W - PAD} y1={H / 2} y2={H / 2} />
        {values.map((v, i) => (
          <rect key={i} className="gd-curve-hit" x={x(i) - step / 2} width={step} height={H}>
            <title>{`${t("curves.minute", { n: i })} : ${signed(v)}`}</title>
          </rect>
        ))}
      </svg>
      {recap && (
        <dl>
          {figures.map(([at, v]) => (
            <div key={at}>
              <dt>{at}</dt>
              <dd className="mono">{signed(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </figure>
  );
}

/** Or et expérience d'après la chronologie de la partie (terminée). */
export default function GoldCurves({ open, data }: { open: OpenMatch; data: MatchTimeline }) {
  const { participants } = open.match;
  const team = participants.find((p) => p.puuid === open.puuid)?.teamId;
  const mine = participants.map((p) => p.teamId === team);
  const curves = (
    [
      ["curves.gold", data.gold],
      ["curves.xp", data.xp],
    ] as const
  ).flatMap(([title, series]) => {
    const values = series?.length === participants.length ? lead(series, mine) : [];
    return values.length > 1 ? [{ title, values }] : [];
  });
  return (
    <section className="gd-card gd-curves" aria-label={t("curves.title")}>
      <h2 aria-label={t("curves.title")}>
        {t("curves.title")} {curves.length > 0 && <Info text={t("curves.how")} />}
      </h2>
      {curves.length === 0 ? (
        <p className="muted">{t("curves.none")}</p>
      ) : (
        <>
          {curves.map((c) => (
            <Curve key={c.title} {...c} recap />
          ))}
        </>
      )}
    </section>
  );
}
