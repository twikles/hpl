// La barre de temps : commandes de lecture, moments, courbe d'or et repères.
import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import type { KeyboardEvent } from "react";
import type { TimelineEvents } from "../../generated/TimelineEvents";
import { t, type TKey } from "../../i18n";
import { duration } from "../../profile-format";
import { signed } from "../match/GoldCurves";
import type { Moment } from "./moments";
import { group, MINUTE, minuteAt, spread } from "./replay";

const W = 1000;
const H = 100;
/** Écart minimal entre deux losanges et entre deux repères, en % de la barre :
 * pleine largeur, ou colonne étroite à côté de la carte agrandie. */
const DIAMOND_GAP = { wide: 3.6, narrow: 9.5 };
const TICK_GAP = { wide: 1.3, narrow: 3.5 };
export const SPEEDS = [1, 2, 4] as const;

interface Props {
  gold: number[];
  /** Durée réelle couverte par la courbe. */
  end: number;
  moments: { moment: Moment; title: string }[];
  events: TimelineEvents | undefined;
  me: number;
  atMs: number;
  playing: boolean;
  speed: number;
  narrow: boolean;
  onSeek: (atMs: number) => void;
  onPlay: () => void;
  onSpeed: (speed: number) => void;
}

/** La courbe d'écart d'or ; le curseur est posé dessus pour cliquer et glisser. */
export function GoldTrack({ gold, end, atMs, onSeek }: Pick<Props, "gold" | "end" | "atMs"> & { onSeek?: Props["onSeek"] }) {
  const last = gold.length - 1;
  const hi = Math.max(0, ...gold);
  const lo = Math.min(0, ...gold);
  // Une courbe d'un seul côté garde quand même l'axe loin du bord.
  const floor = Math.min(lo, -0.2 * hi);
  const ceil = Math.max(hi, -0.2 * lo, 1);
  const x = (m: number) => (Math.min(m * MINUTE, end) / end) * W;
  const y = (v: number) => 4 + ((ceil - v) / (ceil - floor)) * (H - 8);
  const zero = y(0);
  const points = gold.map((v, m) => `${x(m).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `M0,${zero} L${points.replaceAll(" ", " L")} L${W},${zero} Z`;
  const minute = minuteAt(atMs, gold.length, end);
  const cursor = x(atMs / MINUTE);

  return (
    <div className="pg-track">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t("postgame.curve", { n: signed(gold[last]!) })}>
        <clipPath id="pg-up">
          <rect width={W} height={zero} />
        </clipPath>
        <clipPath id="pg-down">
          <rect y={zero} width={W} height={H - zero} />
        </clipPath>
        <path className="pg-area-up" d={area} clipPath="url(#pg-up)" />
        <path className="pg-area-down" d={area} clipPath="url(#pg-down)" />
        <line className="pg-zero" x1="0" x2={W} y1={zero} y2={zero} />
        <polyline className="pg-line" points={points} />
        {onSeek && <line className="pg-cursor" x1={cursor} x2={cursor} y1="0" y2={H} />}
      </svg>
      {onSeek && (
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={minute}
          aria-label={t("postgame.time")}
          aria-valuetext={t("postgame.timeValue", { time: duration(atMs / 1000), gold: signed(gold[minute]!) })}
          onChange={(e) => onSeek(Math.min(end, Number(e.target.value) * MINUTE))}
        />
      )}
    </div>
  );
}

export default function TimeBar({ gold, end, moments, events, me, atMs, playing, speed, narrow, onSeek, onPlay, onSpeed }: Props) {
  const percent = (ms: number) => Math.min(100, (ms / end) * 100);
  const size = narrow ? "narrow" : "wide";
  const places = spread(moments.map((m) => percent(m.moment.atMs)), DIAMOND_GAP[size]);
  const marks = group(
    [
      ...(events?.kills ?? []).map((k) => ({ atMs: k.atMs, mine: k.killer === me || k.victim === me, label: k.victim === me ? t("postgame.mark.death") : k.killer === me ? t("postgame.mark.kill") : t("postgame.mark.other"), objective: false })),
      ...(events?.objectives ?? []).map((o) => ({ atMs: o.atMs, mine: false, label: t(`postgame.objective.${o.kind}` as TKey), objective: true })),
    ],
    (m) => percent(m.atMs),
    TICK_GAP[size],
  );
  const previous = [...moments].reverse().find((m) => atMs > m.moment.atMs);
  const next = moments.find((m) => m.moment.atMs > atMs);
  const step = (e: KeyboardEvent) => e.stopPropagation();

  return (
    <div className="pg-time">
      <div className="pg-controls">
        <button type="button" className="seg" disabled={!previous} onClick={() => previous && onSeek(previous.moment.atMs)}>
          {t("postgame.previous")}
        </button>
        <button type="button" className="seg pg-play" aria-pressed={playing} onClick={onPlay}>
          {t(playing ? "postgame.pause" : "postgame.play")}
        </button>
        <button type="button" className="seg" disabled={!next} onClick={() => next && onSeek(next.moment.atMs)}>
          {t("postgame.next")}
        </button>
        <span className="pg-clock">{t("postgame.clock", { time: duration(atMs / 1000), end: duration(end / 1000) })}</span>
        <span className="pg-speeds" role="group" aria-label={t("postgame.speed")}>
          {SPEEDS.map((s) => (
            <button key={s} type="button" className="seg" aria-pressed={speed === s} onClick={() => onSpeed(s)} onKeyDown={(e) => e.key === " " && step(e)}>
              {t("postgame.times", { n: s })}
            </button>
          ))}
        </span>
        <span className="pg-keys">
          <Info text={`${t("postgame.howTo")} ${t("postgame.keys")}`} />
        </span>
      </div>
      <div className="pg-lane">
        {moments.map(({ moment, title }, i) => (
          <button
            key={moment.atMs}
            type="button"
            className="pg-mark"
            style={{ left: `${places[i]}%` }}
            aria-pressed={atMs === moment.atMs}
            aria-label={`${duration(moment.atMs / 1000)}, ${title}`}
            {...tip(`${duration(moment.atMs / 1000)}, ${title}`)}
            onClick={() => onSeek(moment.atMs)}
          >
            <span>
              <b>{i + 1}</b>
            </span>
          </button>
        ))}
      </div>
      <GoldTrack gold={gold} end={end} atMs={atMs} onSeek={onSeek} />
      {/* Repères à la souris ; au clavier, le curseur et le fil des événements disent la même chose. */}
      <div className="pg-ticks" aria-hidden="true">
        {marks.map((m) => (
          <span
            key={m.items[0]!.atMs}
            className={m.items.some((i) => i.mine) ? "mine" : m.items.some((i) => i.objective) ? "objective" : undefined}
            style={{ left: `${m.at}%` }}
            {...tip(m.items.map((i) => `${duration(i.atMs / 1000)} ${i.label}`).join("\n"))}
            onClick={() => onSeek(m.items[m.items.length - 1]!.atMs)}
          />
        ))}
      </div>
    </div>
  );
}
