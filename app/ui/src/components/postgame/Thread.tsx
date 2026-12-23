// Le fil de la partie : courbe d'écart d'or, moments choisissables, et la carte du moment.
import { Fragment, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { initials } from "../../format";
import { t, type TKey } from "../../i18n";
import { championImage, duration, thousands } from "../../profile-format";
import GameIcon from "../GameIcon";
import { lead, signed } from "../match/GoldCurves";
import { champOf } from "../match/parts";
import { moments, zone, type Moment } from "./moments";

const W = 1200;
const H = 200;
const TOP = 30;
const BOTTOM = 175;
/** Étendue des positions de la Faille en match-v5. */
const MAP_X = 14870;
const MAP_Y = 14980;
/** Écart, en % de la carte, entre des champions au même endroit. */
const SPREAD: readonly (readonly [number, number])[] = [[0, 0], [-4, -10], [10, 3], [3, 10], [-10, 3], [10, -8], [-10, -7], [11, 11], [-9, 11], [0, -13]];

interface Props {
  match: MatchSummary;
  puuid: string;
  data: MatchTimeline;
  catalog: Catalog | null;
}

function words(m: Moment, { match, catalog }: Pick<Props, "match" | "catalog">) {
  const champion = (i: number | null | undefined) => (i === null || i === undefined ? "" : champOf(match.participants[i]!, catalog));
  const where = (z: Moment["myZone"]) => (z ? t(`postgame.zone.${z}` as TKey) : "");
  const objective = m.objective ? t(`postgame.objective.${m.objective}` as TKey) : "";
  const advice = t(`postgame.advice.${m.kind}` as TKey);
  switch (m.kind) {
    case "blindDeath": {
      const by = m.killer === null || m.killer === undefined ? t("postgame.text.executed") : t("postgame.text.killedBy", { champion: champion(m.killer) });
      const ward = m.sinceWardS == null ? t("postgame.text.noWardYet") : t("postgame.text.noWard", { time: duration(m.sinceWardS) });
      return { title: t("postgame.title.blindDeath", { where: t(`postgame.in.${zone(m.x, m.y)}` as TKey) }), text: `${by} ${ward}`, advice };
    }
    case "duelWon": {
      const text = t("postgame.text.duelWon", { champion: champion(m.victim) });
      const ahead = m.goldAhead != null && m.goldAhead > 0 ? ` ${t("postgame.text.goldAhead", { n: thousands(m.goldAhead) })}` : "";
      return { title: t("postgame.title.duelWon", { champion: champion(m.victim) }), text: text + ahead, advice };
    }
    case "fightWon":
    case "fightLost":
      return { title: t(`postgame.title.${m.kind}` as TKey), text: t("postgame.text.fight", { ours: m.ours!, theirs: m.theirs! }), advice };
    case "objectiveLost":
      return {
        title: t(m.away ? "postgame.title.objectiveAway" : "postgame.title.objectiveLost", { objective }),
        text: m.myZone ? t("postgame.text.youWere", { where: where(m.myZone) }) : t("postgame.text.objectiveLost"),
        advice,
      };
    case "objectiveTaken":
      return { title: t("postgame.title.objectiveTaken", { objective }), text: t("postgame.text.objectiveTaken"), advice };
  }
}

function MapView({ moment, match, puuid, catalog }: { moment: Moment } & Omit<Props, "data">) {
  const team = match.participants.find((p) => p.puuid === puuid)?.teamId;
  const place = t(`postgame.place.${zone(moment.x, moment.y)}` as TKey);
  // Champions au même endroit : décalés pour rester tous visibles.
  const taken: [number, number][] = [];
  const pins = moment.pins.map((pin) => {
    const [x, y] = [(pin.x / MAP_X) * 100, (1 - pin.y / MAP_Y) * 100];
    const spot = SPREAD.map(([dx, dy]) => [x + dx, y + dy] as [number, number]).find(([a, b]) => !taken.some(([c, d]) => 8 > Math.hypot(a - c, b - d))) ?? [x, y];
    taken.push(spot);
    return { pin, left: Math.max(4, Math.min(96, spot[0])), top: Math.max(4, Math.min(96, spot[1])) };
  });
  const names = pins.map(({ pin }) => champOf(match.participants[pin.player]!, catalog)).join(", ");
  return (
    <figure className="pg-map">
      <div className="pg-map-box" role="img" aria-label={t("postgame.map", { place, champions: names })}>
        {catalog && <GameIcon src={`https://ddragon.leagueoflegends.com/cdn/${catalog.version}/img/map/map11.png`} className="pg-map-img" fallback={null} />}
        {pins.map(({ pin, left, top }) => {
          const p = match.participants[pin.player]!;
          const name = champOf(p, catalog);
          return (
            <span key={pin.player} className={`pg-pin${p.teamId === team ? "" : " enemy"}`} style={{ left: `${left}%`, top: `${top}%` }} title={name}>
              <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span aria-hidden="true">{initials(name)}</span>} />
            </span>
          );
        })}
      </div>
      <figcaption>
        {place} · {t("postgame.toTheMinute")}
      </figcaption>
    </figure>
  );
}

export default function Thread({ match, puuid, data, catalog }: Props) {
  const [picked, setPicked] = useState(0);
  const team = match.participants.find((p) => p.puuid === puuid)?.teamId;
  const gold = data.gold?.length === match.participants.length ? lead(data.gold, match.participants.map((p) => p.teamId === team)) : [];
  if (2 > gold.length) return <p className="muted">{t("curves.none")}</p>;
  const found = moments(match, data, puuid);
  const current = found?.[Math.min(picked, found.length - 1)];

  const hi = Math.max(0, ...gold);
  const lo = Math.min(0, ...gold);
  // Une courbe d'un seul côté garde quand même l'axe loin du bord.
  const floor = Math.min(lo, -0.2 * hi);
  const ceil = Math.max(hi, -0.2 * lo, 1);
  const x = (m: number) => (m / (gold.length - 1)) * W;
  const y = (v: number) => TOP + ((ceil - v) / (ceil - floor)) * (BOTTOM - TOP);
  const zero = y(0);
  const points = gold.map((v, m) => `${x(m).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `M0,${zero} L${points.replaceAll(" ", " L")} L${W},${zero} Z`;
  /** Point de la courbe à un instant, entre deux minutes. */
  const on = (atMs: number) => {
    const m = Math.min(gold.length - 1, atMs / 60_000);
    const a = gold[Math.floor(m)]!;
    const b = gold[Math.ceil(m)]!;
    return { left: (x(m) / W) * 100, top: (y(a + (b - a) * (m - Math.floor(m))) / H) * 100 };
  };
  const end = gold[gold.length - 1]!;

  return (
    <>
      <div className="pg-curve">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("postgame.curve", { n: signed(end) })}>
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
        </svg>
        {found?.map((m, i) => {
          const at = on(m.atMs);
          return (
            <button
              key={m.atMs}
              type="button"
              className="pg-mark"
              style={{ left: `${at.left}%`, top: `${at.top}%` }}
              aria-pressed={current === m}
              aria-label={`${duration(m.atMs / 1000)}, ${words(m, { match, catalog }).title}`}
              onClick={() => setPicked(i)}
            >
              <span>
                <b>{i + 1}</b>
              </span>
            </button>
          );
        })}
      </div>
      {!found || !current ? (
        <p className="muted pg-none">{t(found ? "postgame.noMoment" : "postgame.noEvents")}</p>
      ) : (
        <div className="pg-moments">
          <div className="pg-list" role="group" aria-label={t("postgame.moments")}>
            {found.map((m, i) => {
              const said = words(m, { match, catalog });
              return (
                <Fragment key={m.atMs}>
                  <button type="button" className="pg-moment" aria-pressed={current === m} onClick={() => setPicked(i)}>
                    <span className="muted">{duration(m.atMs / 1000)}</span>
                    <span>
                      <strong>{said.title}</strong>
                      <span className={m.good ? "good" : "bad"}>{t(m.good ? "postgame.good" : "postgame.bad")}</span>
                    </span>
                  </button>
                  {current === m && (
                    <div className="pg-detail">
                      <p className="muted">{said.text}</p>
                      <p className="pg-advice">{said.advice}</p>
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
          <div className="pg-map-col" aria-live="polite">
            <MapView moment={current} match={match} puuid={puuid} catalog={catalog} />
          </div>
        </div>
      )}
    </>
  );
}
