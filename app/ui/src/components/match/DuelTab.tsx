// Présentation de l'onglet Duel. Les calculs sont dans `duel.ts`, le style sous « Duel » dans theme.css.
import { tip } from "../../ui/Tips";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { RankAverages } from "../../generated/RankAverages";
import { numberFormat, t, type TKey } from "../../i18n";
import { rankRange } from "../lens/metrics";
import { duelGaps, duelRoles, laneVerdict, strengths, type GapId, type GapRow, type Point } from "./duel";
import { Curve, signed } from "./GoldCurves";
import type { OpenMatch } from "./match-data";
import { champOf } from "./parts";
import TimelineGate from "./Timeline";
import type { OnDemand } from "./useOnDemand";

const one = numberFormat({ maximumFractionDigits: 1 });
const two = numberFormat({ maximumFractionDigits: 2 });
/** Écart qui remplit une demi-barre : à la fin, les écarts sont plus grands. */
const SCALE: Record<GapId, { lane: number; end: number }> = {
  gold: { lane: 4000, end: 10_000 },
  cs: { lane: 50, end: 150 },
  xp: { lane: 2000, end: 10_000 },
  damage: { lane: 8000, end: 30_000 },
  vision: { lane: 20, end: 40 },
};
const MOMENTS = ["at10", "at15", "end"] as const;
type Moment = (typeof MOMENTS)[number];
const momentLabel = (m: Moment) => (m === "end" ? t("curves.end") : t("curves.at", { n: m === "at10" ? 10 : 15 }));

interface Props {
  open: OpenMatch;
  catalog: Catalog | null;
  timeline: OnDemand<MatchTimeline>;
  /** Palier solo du joueur, pour la moyenne du champion ; `null` : tous rangs. */
  tier: string | null;
  /** Dans l'écran de fin, le conseil est déjà en tête : pas un second, calculé autrement. */
  quiet?: boolean;
}

function figures(p: Point): string {
  const show = (v: number) => (p.id === "gold" || p.id === "damage" ? count(Math.round(v)) : p.id === "vision" ? two.format(v) : one.format(v));
  const parts = [t(p.id === "deaths" ? "duel.you" : "duel.youPerMin", { n: show(p.mine) })];
  if (p.foe !== null) parts.push(t("duel.foe", { n: show(p.foe) }));
  if (p.average !== null) parts.push(t("duel.champion", { n: show(p.average) }));
  return parts.join(" · ");
}

function Bar({ row, moment }: { row: GapRow; moment: Moment }) {
  const value = row[moment];
  const width = value === null ? 0 : Math.min(50, (Math.abs(value) / SCALE[row.id][moment === "end" ? "end" : "lane"]) * 50);
  return (
    <li>
      <span>{t(`duel.${row.id}` as TKey)}</span>
      <span className="duel-track" aria-hidden="true">
        {value !== null && value !== 0 && <span className={value > 0 ? "up" : "down"} style={{ width: `${width}%` }} />}
      </span>
      {value === null ? (
        <span className="duel-value muted">
          <span aria-hidden="true">{"\u2014"}</span>
          <span className="sr-only">{t("recap.figureUnknown")}</span>
        </span>
      ) : (
        <span className="duel-value">{signed(value)}</span>
      )}
    </li>
  );
}

function Said({ title, points, side }: { title: TKey; points: Point[]; side: "up" | "down" }) {
  return (
    <section aria-label={t(title)}>
      <h3 className="muted">{t(title)}</h3>
      {points.length === 0 ? (
        <p className="muted">{t("duel.nothing")}</p>
      ) : (
        <p>
          {points.map((p) => (
            <span key={p.id}>
              <span className="duel-said" {...tip(figures(p))} tabIndex={0}>
                {t(`duel.say.${side}.${p.id}` as TKey)}
              </span>
              <span className="sr-only"> ({figures(p)})</span>{" "}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

/** Ce qui ressort de sa partie ; la moyenne du champion vient du serveur (aucun appel Riot). */
function Takeaways({ open, tier }: Pick<Props, "open" | "tier">) {
  const bridge = useBridge();
  const [averages, setAverages] = useState<RankAverages | null>(null);
  const me = open.match.participants.find((p) => p.puuid === open.puuid);
  const range = tier ? rankRange(tier) : null;
  const championId = me?.championId;
  const role = me?.role;
  const [min, max] = [range?.min ?? null, range?.max ?? null];
  useEffect(() => {
    if (championId === undefined || !role) return;
    let alive = true;
    bridge
      .getChampionAverages(championId, role, min, max)
      .then((a) => alive && setAverages(a))
      // Pas de moyenne : la comparaison au vis-à-vis reste.
      .catch((err: unknown) => console.error("get_champion_averages", err));
    return () => {
      alive = false;
    };
  }, [bridge, championId, role, min, max]);
  const found = strengths(open.match, open.puuid, averages);
  if (!found) return null;
  return (
    <div className="duel-takeaways">
      <Said title="duel.worked" points={found.strong} side="up" />
      <Said title="duel.improve" points={found.weak} side="down" />
    </div>
  );
}

/** Le duel contre le vis-à-vis, voie par voie, puis ce qui ressort de sa partie. */
export default function DuelTab({ open, catalog, timeline, tier, quiet = false }: Props) {
  const { match, puuid } = open;
  const roles = duelRoles(match, puuid);
  const own = match.participants.find((p) => p.puuid === puuid)?.role;
  const [picked, setPicked] = useState(own && roles.includes(own) ? own : roles[0]!);
  const [moment, setMoment] = useState<Moment>("end");
  const gaps = duelGaps(match, timeline.data, puuid, picked);
  if (!gaps) return null;
  const a = match.participants[gaps.mine]!;
  const b = match.participants[gaps.foe]!;
  const gold = gaps.rows[0]!;
  const you = a.puuid === puuid;
  return (
    <div className="duel">
      <div className="duel-segs" role="group" aria-label={t("duel.role")}>
        {roles.map((r) => (
          <button key={r} type="button" className="seg" aria-pressed={picked === r} onClick={() => setPicked(r)}>
            {ROLE_LABEL[r]}
          </button>
        ))}
      </div>
      <div>
        <h2>{t(`duel.verdict.${laneVerdict(gold.at15 ?? gold.at10, gold.end!)}` as TKey)}</h2>
        <p className="muted">{t("duel.names", { mine: champOf(a, catalog), foe: champOf(b, catalog) })}</p>
      </div>
      <div>
        <div className="duel-segs duel-moments" role="group" aria-label={t("duel.moment")}>
          {MOMENTS.map((m) => (
            <button key={m} type="button" className="seg" aria-pressed={moment === m} onClick={() => setMoment(m)}>
              {momentLabel(m)}
            </button>
          ))}
        </div>
        <div className="duel-sides muted" aria-hidden="true">
          <span>{t("duel.theirSide")}</span>
          <span>{t(you ? "duel.yourSide" : "duel.ourSide")}</span>
        </div>
        <ul className="duel-bars" aria-label={t("duel.gaps")}>
          {gaps.rows.map((r) => (
            <Bar key={r.id} row={r} moment={moment} />
          ))}
        </ul>
      </div>
      <div className="duel-curve">
        <TimelineGate timeline={timeline} players={match.participants.length}>
          {() =>
            gold.curve ? (
              <>
                <Curve values={gold.curve} title="curves.gold" />
                <div className="duel-minutes muted" aria-hidden="true">
                  {[0, Math.round((gold.curve.length - 1) / 2), gold.curve.length - 1].map((n) => (
                    <span key={n}>{t("curves.minute", { n })}</span>
                  ))}
                </div>
              </>
            ) : (
              <p className="muted">{t("curves.none")}</p>
            )
          }
        </TimelineGate>
      </div>
      {!quiet && <Takeaways open={open} tier={tier} />}
    </div>
  );
}
