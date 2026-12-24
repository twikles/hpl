// Le fil de la partie : la partie relue sur la carte, minute par minute.
import Select from "../Select";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t, type TKey } from "../../i18n";
import { duration } from "../../profile-format";
import { lead } from "../match/GoldCurves";
import { champOf } from "../match/parts";
import { takeaways } from "./coach";
import { moments, zone } from "./moments";
import ReplayMap, { LAYERS, Legend, type Layer } from "./ReplayMap";
import ReplayPanel from "./ReplayPanel";
import { endOf, lastMinute, MINUTE } from "./replay";
import Takeaways from "./Takeaways";
import TimeBar, { GoldTrack } from "./TimeBar";
import { words } from "./words";

/** Durée d'une minute de partie à la vitesse ×1. */
const STEP_MS = 800;

interface Props {
  match: MatchSummary;
  puuid: string;
  data: MatchTimeline;
  catalog: Catalog | null;
}

export default function Thread(props: Props) {
  const { match, puuid, data } = props;
  const team = match.participants.find((p) => p.puuid === puuid)?.teamId;
  const gold = data.gold?.length === match.participants.length ? lead(data.gold, match.participants.map((p) => p.teamId === team)) : [];
  if (2 > gold.length) return <p className="muted">{t("curves.none")}</p>;
  // Ancienne chronologie, sans événements : la courbe seule, sans rien inventer.
  if (!data.events) {
    return (
      <>
        <GoldTrack gold={gold} end={endOf(gold.length, match.durationS)} atMs={0} />
        <p className="muted pg-none">{t("postgame.noEvents")}</p>
      </>
    );
  }
  return <Replay {...props} gold={gold} />;
}

function Replay({ match, puuid, data, catalog, gold }: Props & { gold: number[] }) {
  const events = data.events!;
  const me = Math.max(0, match.participants.findIndex((p) => p.puuid === puuid));
  const found = moments(match, data, puuid);
  const end = endOf(gold.length, match.durationS);
  const [atMs, setAt] = useState(() => found?.[0]?.atMs ?? 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [followed, setFollowed] = useState(me);
  const [layer, setLayer] = useState<Layer>("all");
  const [big, setBig] = useState(false);
  const moment = found?.find((m) => m.atMs === atMs);
  const figure = useRef<HTMLElement>(null);
  const review = takeaways({ match, data, me, name: (i) => champOf(match.participants[i]!, catalog) });
  /** D'« À retenir » à la carte : on s'y rend et on la montre. */
  const show = (to: number) => {
    seek(to);
    setLayer("all");
    figure.current?.scrollIntoView?.({ block: "nearest" });
  };

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      const next = Math.min(end, (Math.floor(atMs / MINUTE) + 1) * MINUTE);
      setAt(next);
      if (next >= end) setPlaying(false);
    }, STEP_MS / speed);
    return () => clearTimeout(id);
  }, [playing, atMs, speed, end]);

  const seek = (to: number) => {
    setPlaying(false);
    setAt(Math.max(0, Math.min(end, to)));
  };
  const play = () => {
    if (!playing && atMs >= end) setAt(0);
    setPlaying(!playing);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest(".sel")) return;
    const chosen = found?.[Number(e.key) - 1];
    if (e.key === " " && (e.target as HTMLElement).closest(".pg-pane")) return;
    if (e.key === " " && tag !== "BUTTON") play();
    else if (e.key === "ArrowLeft" && tag !== "INPUT") seek((Math.ceil(atMs / MINUTE) - 1) * MINUTE);
    else if (e.key === "ArrowRight" && tag !== "INPUT") seek((Math.floor(atMs / MINUTE) + 1) * MINUTE);
    else if (chosen) seek(chosen.atMs);
    else return;
    e.preventDefault();
  };

  const champion = champOf(match.participants[followed]!, catalog);
  const said = (() => {
    if (layer === "deaths") {
      const n = events.kills.filter((k) => k.victim === followed).length;
      return followed === me ? t("postgame.say.myDeaths", { n }) : t("postgame.say.deaths", { champion, n });
    }
    if (layer === "path") return t("postgame.say.path", { champion });
    if (layer === "fights") return t("postgame.say.fights", { n: events.kills.length });
    if (layer === "objectives") return t("postgame.say.objectives", { n: events.objectives.length });
    if (moment) return t("postgame.say.moment", { place: t(`postgame.place.${zone(moment.x, moment.y)}` as TKey) });
    return t("postgame.say.minute", { time: duration(atMs / 1000), n: lastMinute(events.kills, atMs).length });
  })();

  return (
    <div className={`pg-replay${big ? " big" : ""}`} role="group" aria-label={t("postgame.replay")} tabIndex={0} onKeyDown={onKey}>
      <Takeaways {...review} onShow={show} />
      <div className="pg-stage">
        <figure className="pg-map" ref={figure}>
          <div className="pg-map-tools">
            <div className="pg-layer">
              <span aria-hidden="true">{t("postgame.layer")}</span>
              <Select<Layer>
                label={t("postgame.layer")}
                value={layer}
                onChange={setLayer}
                options={LAYERS.map((id) => ({ value: id, label: id === "deaths" && followed !== me ? t("postgame.layers.theirDeaths") : t(`postgame.layers.${id}` as TKey) }))}
              />
            </div>
            <button type="button" className="seg" aria-pressed={big} onClick={() => setBig(!big)}>
              {t(big ? "postgame.shrink" : "postgame.grow")}
            </button>
          </div>
          <ReplayMap match={match} catalog={catalog} events={events} minutes={gold.length} end={end} atMs={atMs} moment={moment} layer={layer} me={me} followed={followed} onFollow={setFollowed} />
          <figcaption className="sr-only" aria-live={playing ? "off" : "polite"}>{said}</figcaption>
          <Legend layer={layer} />
        </figure>
        <ReplayPanel match={match} data={data} catalog={catalog} gold={gold} found={found} atMs={atMs} me={me} followed={followed} onFollow={setFollowed} onSeek={seek} />
      </div>
      <TimeBar
        gold={gold}
        end={end}
        moments={(found ?? []).map((m) => ({ moment: m, title: words(m, match, catalog).title }))}
        events={events}
        me={me}
        atMs={atMs}
        playing={playing}
        speed={speed}
        narrow={big}
        onSeek={seek}
        onPlay={play}
        onSpeed={setSpeed}
      />
    </div>
  );
}
