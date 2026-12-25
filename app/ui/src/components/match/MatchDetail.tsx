import { tip } from "../../ui/Tips";
import Glider from "../Glider";
import { useFadeOnChange } from "../../motion";
import { useTabKeys } from "../../ui/tabs";
import { useEffect, useRef, useState } from "react";
import { pct, signClass, signed } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { RankedEntry } from "../../generated/RankedEntry";
import type { RiotId } from "../../generated/RiotId";
import { numberFormat, t, type TKey } from "../../i18n";
import { csPerMin, duration, kdaRatio, queueName, rankLabel, since, thousands, tierKey } from "../../profile-format";
import { useBridge } from "../../bridge";
import { duelRoles } from "./duel";
import DuelTab from "./DuelTab";
import GoldCurves from "./GoldCurves";
import KillMatrix from "./KillMatrix";
import Loadout from "./Loadout";
import MetPlayers from "./MetPlayers";
import { hasExtended, killParticipation, sideTotals, UNKNOWN, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer, ScoreRing, SpellsRunes } from "./parts";
import { rankQueue, RankNote, type SlotRank } from "./Ranks";
import Scoreboard, { Compare } from "./Scoreboard";
import StatMatrix from "./StatMatrix";
import TimelineGate from "./Timeline";
import { useOnDemand, type OnDemand } from "./useOnDemand";
import { vsAverage } from "./vs-average";

const TABS = [
  ["scoreboard", "game.tab.scoreboard"],
  ["duel", "game.tab.duel"],
  ["loadout", "game.tab.loadout"],
  ["details", "game.tab.details"],
  ["advanced", "game.tab.advanced"],
] as const satisfies readonly (readonly [string, TKey])[];
type View = (typeof TABS)[number][0];
/** Une partie refermée plus vite que ça ne coûte aucun appel de rang. */
const RANKS_DELAY_MS = 500;
/** Choix gardé d'une partie à l'autre. */
const VS_KEY = "hpl.vsAverage";
const oneDecimal = numberFormat({ maximumFractionDigits: 2, signDisplay: "exceptZero" });
const points = numberFormat({ style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" });
const whole = numberFormat({ maximumFractionDigits: 0, signDisplay: "exceptZero" });

interface Props {
  open: OpenMatch;
  catalog: Catalog | null;
  /** Rang actuel du joueur dans la file de la partie, s'il est connu. */
  rank: RankedEntry | null;
  /** LP gagnés ou perdus ; `lpApprox` : écart entre deux relevés éloignés. */
  lp: number | null;
  lpApprox?: boolean;
  /** Palier solo du joueur, pour la moyenne du champion du duel. */
  tier?: string | null;
  /** Absent quand le détail est l'écran lui-même (Récap) : pas de bouton de retour. */
  onBack?(): void;
  onPlayer(id: RiotId): void;
  /** Onglets seuls, sans carte d'en-tête ni chiffres : l'écran d'après-partie les a déjà. */
  bare?: boolean;
  initialView?: View;
  /** Chronologie déjà demandée par l'écran qui l'entoure. */
  timeline?: OnDemand<MatchTimeline>;
}

/** Détail d'une partie : carte d'en-tête, cinq chiffres, puis quatre vues. */
export default function MatchDetail({ open, catalog, rank, lp, lpApprox = false, tier, onBack, onPlayer, bare = false, initialView = "scoreboard", timeline: given }: Props) {
  const [chosen, setView] = useState<View>(initialView);
  const back = useRef<HTMLButtonElement>(null);
  const { match, scores, puuid } = open;
  const bridge = useBridge();
  // Pas de vis-à-vis (ARAM, remake, rôles inconnus) : pas d'onglet Duel, même demandé à l'ouverture.
  const duel = duelRoles(match, puuid).length > 0;
  const view: View = chosen === "duel" && !duel ? "scoreboard" : chosen;
  const own = useOnDemand(!given && (view === "duel" || view === "loadout" || view === "advanced"), () => bridge.getMatchTimeline(match.matchId));
  const timeline = given ?? own;
  const ranks = useOnDemand(view === "scoreboard", () => bridge.getMatchRanks(match.matchId), RANKS_DELAY_MS);
  const [compared, setCompared] = useState(() => localStorage.getItem(VS_KEY) === "1");
  const past = useOnDemand(compared, () => bridge.getHistory(puuid, 0, null));
  const toggle = () => {
    localStorage.setItem(VS_KEY, compared ? "0" : "1");
    setCompared(!compared);
  };
  // La ligne cliquée a disparu avec la liste : le focus suit dans le détail.
  useEffect(() => back.current?.focus(), [match.matchId]);
  const p = match.participants.find((x) => x.puuid === puuid);
  if (!p) return null;
  const queue = rankQueue(match.queueId);
  // La réponse suit l'ordre des participants ; un joueur non lu n'a rien.
  const rankOf = (id: string): SlotRank => {
    const read = ranks.data?.currentRank[match.participants.findIndex((x) => x.puuid === id)];
    if (read) return read[queue];
    return id === puuid && rank ? rank : undefined;
  };
  const score = scores?.find((s) => s.puuid === puuid);
  const win = !match.remake && p.win;
  const result = match.remake ? t("match.remake") : p.win ? t("match.win") : t("match.loss");
  const kp = killParticipation(p, match);
  const teamDamage = sideTotals(match, p.teamId).damage;
  const band: [TKey, string, string?][] = [
    ["game.band.kda", `${p.kills} / ${p.deaths} / ${p.assists}`, `${kdaRatio(p.kills, p.deaths, p.assists)} KDA`],
    ["game.band.kp", kp === null ? UNKNOWN : pct(kp)],
    ["game.band.cs", String(p.cs), match.remake ? undefined : t("recap.perMin", { n: csPerMin(p.cs, match.durationS) })],
    ["game.band.damage", thousands(p.damage), teamDamage > 0 ? t("game.band.share", { pct: pct(p.damage / teamDamage) }) : undefined],
    ["game.band.vision", hasExtended(p) ? String(p.visionScore) : UNKNOWN],
  ];
  const against = compared && past.data ? vsAverage(match, past.data.matches, puuid, past.data.scores) : null;
  if (against) {
    const { delta, games } = against;
    const note = t("game.vs.over", { n: games });
    const shown = (v: number | null, format: Intl.NumberFormat, scale = 1) => (v === null ? UNKNOWN : format.format(v * scale));
    band.splice(
      0,
      band.length,
      ["game.band.kda", shown(delta.kda, oneDecimal), note],
      ["game.band.kp", shown(delta.kp, points), note],
      ["game.band.cs", shown(delta.csMin, oneDecimal), t("game.vs.perMin")],
      ["game.band.damage", shown(delta.dmgMin, whole), t("game.vs.perMin")],
      ["game.band.vision", shown(delta.visionMin, oneDecimal), t("game.vs.perMin")],
    );
  }
  const shownTabs = TABS.filter(([id]) => id !== "duel" || duel);
  const tab = useTabKeys(shownTabs.length, shownTabs.findIndex(([id]) => id === view), (i) => setView(shownTabs[i]![0]));
  const fade = useFadeOnChange<HTMLDivElement>(view);

  return (
    <div className="gd">
      {onBack && (
        <button ref={back} type="button" className="gd-back" onClick={onBack}>
          {t("game.back")}
        </button>
      )}
      {!bare && (
        <>
      <section className={`gd-head ${win ? "win" : "loss"}`} aria-label={t("game.summary")}>
        <ChampFace p={p} catalog={catalog} size={52} level />
        <SpellsRunes p={p} catalog={catalog} />
        <div className="gd-title">
          <h1>
            {nameOfPlayer(p, catalog)}
            {p.tagLine && <span className="muted">#{p.tagLine}</span>}
            {rank && (
              <span className={`gd-rank tier-${tierKey(rank.tier)}`} {...tip(t("game.rankNow"))}>
                <span className="sr-only">{t("game.rankNow")} : </span>
                {rankLabel(rank.tier, rank.division)}
              </span>
            )}
          </h1>
          <p>
            {[champOf(p, catalog), queueName(match.queueId), duration(match.durationS), since(match.gameCreation, Date.now())].join(" · ")}
            {lp !== null && (
              <strong className={signClass(lp, "lp-up", "lp-down")} {...tip(lpApprox ? t("lp.approx") : undefined)}>
                {" "}
                {lpApprox && "≈ "}
                {signed(lp)} LP
              </strong>
            )}
          </p>
        </div>
        <div className="gd-verdict">
          {score && !match.remake && <ScoreRing score={score} size={54} />}
          <strong>{result}</strong>
        </div>
      </section>
      <div className="gd-vs">
        <button type="button" className="seg" aria-pressed={compared} {...tip(t("game.vs.help"))} onClick={toggle}>
          {t("game.vs.toggle")}
        </button>
        {compared && !against && (
          <span className="muted" role="status">
            {t(past.data ? "game.vs.few" : past.error ? "game.vs.failed" : "common.loading")}
          </span>
        )}
      </div>
      <ul className="gd-band" aria-label={t("game.keyStats")}>
        {band.map(([label, value, hint]) => (
          <li key={label}>
            <strong className="mono">{value}</strong>
            <span>
              {t(label)}
              {hint && <> · {hint}</>}
            </span>
          </li>
        ))}
      </ul>
      <Compare open={open} />
        </>
      )}
      <div className="gd-tabs" role="tablist" aria-label={t("game.tabs")}>
            <Glider />
        {shownTabs.map(([id, label], i) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`gd-tab-${id}`}
            aria-selected={view === id}
            aria-controls="gd-panel"
            {...tab(i)}
            onClick={() => setView(id)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div ref={fade} className="gd-panel" role="tabpanel" id="gd-panel" aria-labelledby={`gd-tab-${view}`}>
        {view === "scoreboard" ? (
          <>
            <RankNote ranks={ranks} queueId={match.queueId} players={match.participants.length} />
            <Scoreboard open={open} catalog={catalog} rankOf={rankOf} onPlayer={onPlayer} />
            <MetPlayers key={match.matchId} open={open} catalog={catalog} />
          </>
        ) : view === "duel" ? (
          <DuelTab open={open} catalog={catalog} timeline={timeline} tier={tier ?? rank?.tier ?? null} />
        ) : view === "loadout" ? (
          <Loadout open={open} catalog={catalog} timeline={timeline} />
        ) : view === "details" ? (
          <StatMatrix open={open} catalog={catalog} />
        ) : (
          <TimelineGate timeline={timeline} players={match.participants.length}>
            {(data) => (
              <>
                <GoldCurves open={open} data={data} />
                <KillMatrix open={open} catalog={catalog} data={data} />
              </>
            )}
          </TimelineGate>
        )}
      </div>
    </div>
  );
}
