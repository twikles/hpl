// La carte à l'instant choisi, et les couches « toute la partie ».
import { tip } from "../../ui/Tips";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { ObjectiveEvent } from "../../generated/ObjectiveEvent";
import type { TimelineEvents } from "../../generated/TimelineEvents";
import { initials } from "../../format";
import { t, type TKey } from "../../i18n";
import { championImage, duration } from "../../profile-format";
import GameIcon from "../GameIcon";
import { champOf } from "../match/parts";
import { zone, type Moment } from "./moments";
import { cluster, lastMinute, layout, minuteAt, onMap, type Point, shotShown } from "./replay";

export const LAYERS = ["all", "deaths", "path", "fights", "objectives"] as const;
export type Layer = (typeof LAYERS)[number];

/** Diamètres en % de la carte. */
const PIN = 6.4;
const FOLLOWED = 8;
const CROSS = 3.4;
const ICON = 5;
/** Minutes de traînée du joueur suivi. */
const TRAIL = 4;

interface Props {
  match: MatchSummary;
  catalog: Catalog | null;
  events: TimelineEvents;
  minutes: number;
  end: number;
  atMs: number;
  moment: Moment | undefined;
  layer: Layer;
  me: number;
  followed: number;
  onFollow: (player: number) => void;
}

const short = (kind: ObjectiveEvent["kind"]) => t(`postgame.objectiveShort.${kind}` as TKey);
const path = (points: Point[]) => points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
const at = (p: Point) => ({ left: `${p.x}%`, top: `${p.y}%` });

/** Ce que veulent dire les signes, couche par couche. */
const LEGEND: Record<Layer, readonly string[]> = {
  all: ["ours", "theirs", "cross", "shot", "pit", "trail"],
  deaths: ["spot"],
  path: ["ours", "trail"],
  fights: ["spot"],
  objectives: ["pit"],
};

export function Legend({ layer }: { layer: Layer }) {
  return (
    <ul className="pg-legend" aria-label={t("postgame.legend")}>
      {LEGEND[layer].map((id) => (
        <li key={id}>
          <i className={`pg-key ${id}`} aria-hidden="true" />
          {t(`postgame.legend.${id}` as TKey)}
        </li>
      ))}
    </ul>
  );
}

export default function ReplayMap({ match, catalog, events, minutes, end, atMs, moment, layer, me, followed, onFollow }: Props) {
  const team = match.participants[me]!.teamId;
  const minute = minuteAt(atMs, minutes, end);
  const name = (i: number) => champOf(match.participants[i]!, catalog);
  const known = (i: number, m: number): Point | null => {
    const p = events.positions[i]?.[m];
    return p && (p[0] !== 0 || p[1] !== 0) ? onMap(p[0], p[1]) : null;
  };

  // Champions : position de la minute, ou lieu exact au moment d'un événement.
  const exact = new Map(moment?.pins.filter((p) => p.exact).map((p) => [p.player, onMap(p.x, p.y)]));
  const wanted = match.participants.flatMap((_, i) => {
    const point = exact.get(i) ?? known(i, minute) ?? (moment?.pins.some((p) => p.player === i) ? onMap(moment.pins.find((p) => p.player === i)!.x, moment.pins.find((p) => p.player === i)!.y) : null);
    if (!point || (layer !== "all" && !(layer === "path" && i === followed))) return [];
    return [{ i, ...point, size: i === followed ? FOLLOWED : PIN }];
  });
  // Le joueur suivi puis les acteurs du moment gardent leur place.
  const rank = (i: number) => (i === followed ? 0 : exact.has(i) ? 1 : 2);
  wanted.sort((a, b) => rank(a.i) - rank(b.i));

  const kills = layer === "all" ? lastMinute(events.kills, atMs) : [];
  const crosses = kills.map((k) => ({ ...onMap(k.x, k.y), size: CROSS, kill: k }));
  const taken = layer === "all" ? lastMinute(events.objectives, atMs).map((o) => ({ ...onMap(o.x, o.y), size: ICON, objective: o })) : [];
  const placed = layout([...wanted, ...crosses, ...taken]);
  const pins = wanted.map((w, n) => ({ ...w, ...placed[n]! }));
  const dead = crosses.map((c, n) => ({ ...c, ...placed[wanted.length + n]! }));
  const icons = taken.map((o, n) => ({ ...o, ...placed[wanted.length + crosses.length + n]! }));
  const where = (i: number) => pins.find((p) => p.i === i);

  // Couches sur toute la partie : les lieux proches sont réunis, avec leur compte.
  const spots =
    layer === "deaths" || layer === "fights"
      ? cluster(
          events.kills.filter((k) => layer === "fights" || k.victim === followed).map((k) => ({ ...onMap(k.x, k.y), atMs: k.atMs })),
          ICON,
        )
      : [];
  const pits = layer === "objectives" ? cluster(events.objectives.map((o) => ({ ...onMap(o.x, o.y), o })), ICON + 1) : [];
  const route = Array.from({ length: layer === "path" ? minutes : TRAIL + 1 }, (_, n) => (layer === "path" ? n : minute - TRAIL + n)).flatMap((m) => (0 > m ? [] : (known(followed, m) ?? [])));
  const here = where(followed);
  if (layer === "all" && here) route.push(here);

  const place = t(`postgame.place.${zone(moment?.x ?? 0, moment?.y ?? 0)}` as TKey);
  const names = pins.map((p) => name(p.i)).join(", ");
  const label = moment && layer === "all" ? t("postgame.map", { place, champions: names }) : t("postgame.mapAt", { time: duration(atMs / 1000), champions: names });

  return (
    <div className="pg-map-box" role="group" aria-label={label}>
      {catalog?.version && <GameIcon src={`https://ddragon.leagueoflegends.com/cdn/${catalog.version}/img/map/map11.png`} className="pg-map-img" fallback={null} />}
      <svg className="pg-map-lines" viewBox="0 0 100 100" aria-hidden="true">
        {(layer === "all" || layer === "path") && route.length > 1 && <polyline className="pg-trail" points={path(route)} />}
        {dead.map((c) => {
          const from = c.kill.killer === null ? undefined : where(c.kill.killer);
          return from && shotShown(from, c) && <line key={`${c.kill.atMs}-${c.kill.victim}`} className={match.participants[c.kill.killer!]!.teamId === team ? "pg-shot" : "pg-shot enemy"} x1={from.x} y1={from.y} x2={c.x} y2={c.y} />;
        })}
      </svg>
      {dead.map((c) => (
        <span key={`${c.kill.atMs}-${c.kill.victim}`} className={`pg-cross${match.participants[c.kill.victim]!.teamId === team ? "" : " enemy"}`} style={at(c)} role="img" aria-label={t("postgame.feed.death", { champion: name(c.kill.victim), time: duration(c.kill.atMs / 1000) })} {...tip(t("postgame.feed.death", { champion: name(c.kill.victim), time: duration(c.kill.atMs / 1000) }))} />
      ))}
      {icons.map((i) => (
        <span key={i.objective.atMs} className={`pg-pit${i.objective.teamId === team ? "" : " enemy"}`} style={at(i)} role="img" aria-label={t(`postgame.objective.${i.objective.kind}` as TKey)} {...tip(t(`postgame.objective.${i.objective.kind}` as TKey))}>
          {short(i.objective.kind)}
        </span>
      ))}
      {spots.map((s) => (
        <span key={`${s.x}-${s.y}`} className="pg-spot" style={at(s)} role="img" aria-label={s.items.map((k) => duration(k.atMs / 1000)).join(", ")} {...tip(s.items.map((k) => duration(k.atMs / 1000)).join(", "))}>
          {s.items.length > 1 ? s.items.length : ""}
        </span>
      ))}
      {pits.map((s) => {
        const kinds = new Set(s.items.map((k) => k.o.kind));
        return (
          <span key={`${s.x}-${s.y}`} className="pg-pit all" style={at(s)} role="img" aria-label={s.items.map((k) => `${t(`postgame.objective.${k.o.kind}` as TKey)} ${duration(k.o.atMs / 1000)}`).join(", ")} {...tip(s.items.map((k) => `${t(`postgame.objective.${k.o.kind}` as TKey)} ${duration(k.o.atMs / 1000)}`).join(", "))}>
            {kinds.size === 1 ? short(s.items[0]!.o.kind) : ""}
            {s.items.length > 1 && <b>{s.items.length}</b>}
          </span>
        );
      })}
      {pins.map((pin) => {
        const p = match.participants[pin.i]!;
        const champion = name(pin.i);
        const said = pin.i === me ? t("postgame.pinYou", { champion }) : champion;
        const faded = moment ? !moment.pins.some((m) => m.player === pin.i) : pin.i !== followed;
        return (
          // Le support couvre la carte : son déplacement en % suit la taille de la carte.
          <span key={pin.i} className={`pg-move${pin.i === followed ? " front" : ""}`} style={{ transform: `translate(${pin.x}%, ${pin.y}%)` }}>
            <button
              type="button"
              className={`pg-pin${p.teamId === team ? "" : " enemy"}${pin.i === me ? " me" : ""}${pin.i === followed ? " followed" : ""}${faded ? (moment ? " out" : " dim") : ""}`}
              aria-label={t("postgame.follow", { champion: said })}
              aria-pressed={pin.i === followed}
              {...tip(t("postgame.followHint", { champion: said }))}
              onClick={() => onFollow(pin.i)}
            >
              <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span aria-hidden="true">{initials(champion)}</span>} />
            </button>
          </span>
        );
      })}
    </div>
  );
}
