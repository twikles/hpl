import Glider from "../Glider";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { RankedEntry } from "../../generated/RankedEntry";
import type { RiotId } from "../../generated/RiotId";
import { t, type TKey } from "../../i18n";
import { csPerMin, duration, kdaRatio, queueName, rankLabel, since, thousands, tierKey } from "../../profile-format";
import Loadout from "./Loadout";
import { hasExtended, killParticipation, sideTotals, UNKNOWN, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer, ScoreRing, SpellsRunes } from "./parts";
import Scoreboard, { Compare } from "./Scoreboard";
import StatMatrix from "./StatMatrix";

const TABS = [
  ["scoreboard", "game.tab.scoreboard"],
  ["loadout", "game.tab.loadout"],
  ["details", "game.tab.details"],
] as const satisfies readonly (readonly [string, TKey])[];
type View = (typeof TABS)[number][0];
const STEP: Partial<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

interface Props {
  open: OpenMatch;
  catalog: Catalog | null;
  /** Rang actuel du joueur dans la file de la partie, s'il est connu. */
  rank: RankedEntry | null;
  /** LP gagnés ou perdus, seulement quand ils sont certains. */
  lp: number | null;
  /** Absent quand le détail est l'écran lui-même (Récap) : pas de bouton de retour. */
  onBack?(): void;
  onPlayer(id: RiotId): void;
}

/** Détail d'une partie : carte d'en-tête, cinq chiffres, puis trois vues. */
export default function MatchDetail({ open, catalog, rank, lp, onBack, onPlayer }: Props) {
  const [view, setView] = useState<View>("scoreboard");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const back = useRef<HTMLButtonElement>(null);
  const { match, scores, puuid } = open;
  // La ligne cliquée a disparu avec la liste : le focus suit dans le détail.
  useEffect(() => back.current?.focus(), [match.matchId]);
  const p = match.participants.find((x) => x.puuid === puuid);
  if (!p) return null;
  const score = scores?.find((s) => s.puuid === puuid);
  const win = !match.remake && p.win;
  const result = match.remake ? t("match.remake") : p.win ? t("match.win") : t("match.loss");
  const kp = killParticipation(p, match);
  const teamDamage = sideTotals(match, p.teamId).damage;
  const band: [TKey, string, string?][] = [
    ["game.band.kda", `${p.kills} / ${p.deaths} / ${p.assists}`, `${kdaRatio(p.kills, p.deaths, p.assists)} KDA`],
    ["game.band.kp", kp === null ? UNKNOWN : pct(kp)],
    ["game.band.cs", String(p.cs), t("recap.perMin", { n: csPerMin(p.cs, match.durationS) })],
    ["game.band.damage", thousands(p.damage), teamDamage > 0 ? t("game.band.share", { pct: pct(p.damage / teamDamage) }) : undefined],
    ["game.band.vision", hasExtended(p) ? String(p.visionScore) : UNKNOWN],
  ];
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = STEP[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    setView(TABS[next]![0]);
    tabs.current[next]?.focus();
  };

  return (
    <div className="gd">
      {onBack && (
        <button ref={back} type="button" className="gd-back" onClick={onBack}>
          {t("game.back")}
        </button>
      )}
      <section className={`gd-head ${win ? "win" : "loss"}`} aria-label={t("game.summary")}>
        <ChampFace p={p} catalog={catalog} size={52} level />
        <SpellsRunes p={p} catalog={catalog} />
        <div className="gd-title">
          <h1>
            {nameOfPlayer(p, catalog)}
            {p.tagLine && <span className="muted">#{p.tagLine}</span>}
            {rank && (
              <span className={`gd-rank tier-${tierKey(rank.tier)}`} title={t("game.rankNow")}>
                <span className="sr-only">{t("game.rankNow")} : </span>
                {rankLabel(rank.tier, rank.division)}
              </span>
            )}
          </h1>
          <p>
            {[champOf(p, catalog), queueName(match.queueId), duration(match.durationS), since(match.gameCreation, Date.now())].join(" · ")}
            {lp !== null && (
              <strong className={lp < 0 ? "lp-down" : "lp-up"}>
                {" "}
                {lp > 0 ? "+" : "−"}
                {Math.abs(lp)} LP
              </strong>
            )}
          </p>
        </div>
        <div className="gd-verdict">
          {score && <ScoreRing score={score} size={54} />}
          <strong>{result}</strong>
        </div>
      </section>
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
      <div className="gd-tabs" role="tablist" aria-label={t("game.tabs")}>
            <Glider />
        {TABS.map(([id, label], i) => (
          <button
            key={id}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`gd-tab-${id}`}
            aria-selected={view === id}
            aria-controls="gd-panel"
            tabIndex={view === id ? 0 : -1}
            onClick={() => setView(id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div className="gd-panel" role="tabpanel" id="gd-panel" aria-labelledby={`gd-tab-${view}`}>
        {view === "scoreboard" ? (
          <Scoreboard open={open} catalog={catalog} rank={rank} onPlayer={onPlayer} />
        ) : view === "loadout" ? (
          <Loadout open={open} catalog={catalog} />
        ) : (
          <StatMatrix open={open} catalog={catalog} />
        )}
      </div>
    </div>
  );
}
