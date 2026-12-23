import { useEffect, useState } from "react";
import { initials, ROLE_LABEL, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Draft } from "../../generated/Draft";
import type { DraftPick } from "../../generated/DraftPick";
import type { TierEntry } from "../../generated/TierEntry";
import { t, type TKey } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import GameIcon from "../GameIcon";
import Art from "../home/dash/Art";
import { splashOf } from "../home/dash/dash-data";
import RoleIcon from "../tierlist/RoleIcon";
import { entryOf, teamRadar, teamWinRate, type Axes } from "./estimate";

/** Secondes restantes, rafraîchies en continu. */
function useRemaining(endsAtMs: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAtMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [endsAtMs]);
  return endsAtMs === null ? null : Math.max(0, Math.ceil((endsAtMs - now) / 1000));
}

const PHASES: Record<string, TKey> = {
  PLANNING: "draft.planning",
  BAN_PICK: "draft.banPick",
  FINALIZATION: "draft.finalization",
  GAME_STARTING: "draft.launching",
};

function Timer({ draft }: { draft: Draft }) {
  const launching = draft.phase === "GAME_STARTING";
  const left = useRemaining(launching ? null : draft.endsAtMs);
  // Plus long reste vu dans la phase : la ligne se vide à partir de là.
  const [total, setTotal] = useState({ phase: draft.phase, seconds: 0 });
  if (left !== null && (total.phase !== draft.phase || left > total.seconds)) setTotal({ phase: draft.phase, seconds: left });
  const label = PHASES[draft.phase];
  if (!label || (left === null && !launching)) return null;
  return (
    <div className="sx-timer" role="timer">
      <span>{t(label)}</span>
      {left !== null && (
        <>
          <strong>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</strong>
          <i className="sx-track" aria-hidden="true">
            <b style={{ transform: `scaleX(${total.seconds > 0 ? left / total.seconds : 0})` }} />
          </i>
        </>
      )}
    </div>
  );
}

/** Ce que disent nos winrates des champions choisis : une comparaison, pas une prédiction. */
function Estimate({ draft, entries }: { draft: Draft; entries: TierEntry[] }) {
  const mine = teamWinRate(draft.allies, entries);
  const theirs = teamWinRate(draft.enemies, entries);
  // La place est gardée même sans chiffres : les cartes ne bougent pas quand ils arrivent.
  if (!mine || !theirs)
    return (
      <section className="sx-estimate" aria-label={t("draft.estimate")}>
        <h2>{t("draft.estimateTitle")}</h2>
        <div className="sx-versus">
          <strong className="mine">—</strong>
          <div className="sx-bar none" aria-hidden="true" />
          <strong className="theirs">—</strong>
        </div>
        <small>{t("draft.estimateNone")}</small>
      </section>
    );
  const share = mine.winRate / (mine.winRate + theirs.winRate);
  return (
    <section className="sx-estimate" aria-label={t("draft.estimate")}>
      <h2>{t("draft.estimateTitle")}</h2>
      <div className="sx-versus">
        <strong className="mine">{pct(mine.winRate)}</strong>
        <div className="sx-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${share})` }} />
        </div>
        <strong className="theirs">{pct(theirs.winRate)}</strong>
      </div>
      <small>{t("draft.estimateNote", { mine: mine.champions, theirs: theirs.champions })}</small>
    </section>
  );
}

const AXES: readonly { key: keyof Axes; label: TKey }[] = [
  { key: "early", label: "draft.early" },
  { key: "mid", label: "draft.midGame" },
  { key: "late", label: "draft.late" },
  { key: "dealt", label: "draft.dealt" },
  { key: "taken", label: "draft.taken" },
];

const isRate = (key: keyof Axes) => key === "early" || key === "mid" || key === "late";

/** La grille et les axes sont toujours là ; les deux équipes s'y posent dès qu'on a leurs chiffres. */
function Radar({ teams }: { teams: { mine: Axes; theirs: Axes } | null }) {
  // Winrates sur une échelle fixe (40 à 60 %) ; dégâts rapportés à la meilleure équipe.
  const scale = (team: Axes, other: Axes, key: keyof Axes) =>
    isRate(key) ? Math.min(1, Math.max(0.05, (team[key] - 0.4) / 0.2)) : team[key] / (Math.max(team[key], other[key]) || 1);
  const at = (i: number, r: number) => {
    const angle = (Math.PI * 2 * i) / AXES.length - Math.PI / 2;
    return [173 + Math.cos(angle) * r * 115, 142 + Math.sin(angle) * r * 115] as const;
  };
  const shape = (team: Axes, other: Axes) => AXES.map((a, i) => at(i, scale(team, other, a.key)).join(",")).join(" ");
  const say = (team: Axes) => AXES.map((a) => `${t(a.label)} ${isRate(a.key) ? pct(team[a.key]) : Math.round(team[a.key])}`).join(", ");
  return (
    <svg
      className="sx-radar"
      viewBox="0 0 346 260"
      {...(teams ? { role: "img", "aria-label": t("draft.radar", { mine: say(teams.mine), theirs: say(teams.theirs) }) } : { "aria-hidden": true })}
    >
      {[1, 0.66, 0.33].map((r) => (
        <polygon key={r} className="grid" points={AXES.map((_, i) => at(i, r).join(",")).join(" ")} />
      ))}
      {teams && (
        <>
          <polygon className="mine" points={shape(teams.mine, teams.theirs)} />
          <polygon className="theirs" points={shape(teams.theirs, teams.mine)} />
        </>
      )}
      {AXES.map((a, i) => {
        // Au-dessus des sommets hauts, au-dessous des sommets bas : rien ne déborde sur les côtés.
        const [x, y] = at(i, 1);
        return (
          <text key={a.key} x={x} y={y > 180 ? y + 22 : y - 11} textAnchor="middle">
            {t(a.label)}
          </text>
        );
      })}
    </svg>
  );
}

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  entries: TierEntry[];
  loading: boolean;
  axesOf(pick: DraftPick): Axes | null;
}

/** Cinq cases par équipe, à leur place dès le début. */
function Bans({ ids = [], label, cls, catalog }: { ids?: number[]; label: TKey; cls: string; catalog: Catalog | null }) {
  return (
    <ul className={`sx-bans ${cls}`} aria-label={t(label)}>
      {Array.from({ length: 5 }, (_, i) => {
        const id = ids[i];
        const name = id ? championName(catalog, id, "") : "";
        return (
          <li key={i} className={id ? "sx-ban" : "sx-ban none"} title={name || undefined}>
            {id ? <GameIcon src={championImage(catalog, id, "")} fallback={<span className="sx-noimg">{initials(name)}</span>} /> : null}
            <span className="sr-only">{id ? t("draft.banned", { name }) : t("draft.noBan")}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function Teams({ draft, catalog, entries, loading, axesOf }: Props) {
  const mine = teamRadar(draft.allies.map(axesOf));
  const theirs = teamRadar(draft.enemies.map(axesOf));

  const team = (label: TKey, picks: DraftPick[], cls: string) => (
    <ul className={`sx-team ${cls}`} aria-label={t(label)}>
      {picks.map((p, i) => {
        const entry = p.championId ? entryOf(p, entries) : undefined;
        const name = p.championId ? championName(catalog, p.championId, "") : t("draft.empty");
        return (
          <li key={i} className={!p.me ? undefined : draft.myTurn ? "me turn" : "me"}>
            <div className={p.championId === 0 ? "sx-card empty" : p.hovering ? "sx-card hovering" : "sx-card"} title={name}>
              {p.championId !== 0 && <Art key={p.championId} src={splashOf(catalog, p.championId, "")} />}
              {p.championId === 0 && <RoleIcon role={p.role} />}
              {entry && (
                <span className={`sx-tier g-${entry.grade.toLowerCase().replace("+", "plus")}`}>
                  {entry.grade}
                  <small aria-hidden="true">tier</small>
                </span>
              )}
              {loading && p.championId !== 0 && <span className="sx-tier skel" aria-hidden="true" />}
              <span className="sx-name">{name}</span>
              {p.hovering && <span className="sx-hover">{t("draft.hovering")}</span>}
              {p.me && draft.myTurn && <span className="sx-turn">{t("draft.yourTurn")}</span>}
            </div>
            <span className="sx-role">
              {p.role && (
                <>
                  <RoleIcon role={p.role} />
                  <span className="sr-only">{ROLE_LABEL[p.role]}</span>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className="sx-top">
        <Bans ids={draft.allyBans} label="draft.bansMine" cls="mine" catalog={catalog} />
        <Bans ids={draft.enemyBans} label="draft.bansTheirs" cls="theirs" catalog={catalog} />
        <Timer draft={draft} />
        <Estimate draft={draft} entries={entries} />
      </div>
      <div className="sx-teams">
        {team("draft.mine", draft.allies, "mine")}
        <div className="sx-middle">
          <Radar teams={mine && theirs ? { mine, theirs } : null} />
        </div>
        {team("draft.theirs", draft.enemies, "theirs")}
      </div>
    </>
  );
}
