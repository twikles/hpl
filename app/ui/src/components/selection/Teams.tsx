import Info from "../page/Info";
import { tip } from "../../ui/Tips";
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
import { portraitOf } from "../home/dash/dash-data";
import RoleIcon from "../tierlist/RoleIcon";
import { entryOf, teamRadar, teamWinRate, type Axes } from "./estimate";

/** Secondes restantes, rafraîchies en continu. */
function useRemaining(endsAtMs: number | null): number | null {
  const seconds = () => (endsAtMs === null ? null : Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000)));
  // Regardé souvent, mais l'état ne change (donc ne redessine) qu'à chaque seconde.
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (endsAtMs === null) return;
    setLeft(seconds());
    const timer = setInterval(() => setLeft(seconds()), 250);
    return () => clearInterval(timer);
  }, [endsAtMs]);
  return endsAtMs === null ? null : left;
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
  // Deux moyennes indépendantes : ni barre partagée ni part de 100, elles n'en
  // sont pas une. La place est gardée même sans chiffres.
  return (
    <section className="sx-estimate" aria-label={t("draft.estimate")}>
      <h2 aria-label={t("draft.estimateTitle")}>
        {t("draft.estimateTitle")} {mine && theirs && <Info text={t("draft.estimateNote", { mine: mine.champions, theirs: theirs.champions })} />}
      </h2>
      <div className="sx-versus">
        <strong className="mine">{mine ? pct(mine.winRate) : "\u2014"}</strong>
        <strong className="theirs">{theirs ? pct(theirs.winRate) : "\u2014"}</strong>
      </div>
      {!(mine && theirs) && <small>{t("draft.estimateNone")}</small>}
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

/** Rayon du radar : laisse la place aux noms de part et d'autre. */
const RADIUS = 90;
const isRate = (key: keyof Axes) => key === "early" || key === "mid" || key === "late";

/** La grille et les axes sont toujours là ; les deux équipes s'y posent dès qu'on a leurs chiffres. */
function Radar({ teams }: { teams: { mine: Axes; theirs: Axes } | null }) {
  // Winrates sur une échelle fixe (40 à 60 %) ; dégâts rapportés à la meilleure équipe.
  const scale = (team: Axes, other: Axes, key: keyof Axes) =>
    isRate(key) ? Math.min(1, Math.max(0.05, (team[key] - 0.4) / 0.2)) : team[key] / (Math.max(team[key], other[key]) || 1);
  const at = (i: number, r: number) => {
    const angle = (Math.PI * 2 * i) / AXES.length - Math.PI / 2;
    return [173 + Math.cos(angle) * r * RADIUS, 142 + Math.sin(angle) * r * RADIUS] as const;
  };
  const shape = (team: Axes, other: Axes) => AXES.map((a, i) => at(i, scale(team, other, a.key)).join(",")).join(" ");
  const say = (team: Axes) => AXES.map((a) => `${t(a.label)} ${isRate(a.key) ? pct(team[a.key]) : Math.round(team[a.key])}`).join(", ");
  return (
    <svg
      className="sx-radar"
      viewBox="-26 0 398 260"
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
        // Le sommet du haut a son nom au-dessus, ceux du bas au-dessous, ceux
        // des côtés vers l'extérieur : le tracé ne passe jamais sur un nom.
        const [x, y] = at(i, 1);
        const low = y > 180;
        const side = low || Math.abs(x - 173) < 1 ? 0 : Math.sign(x - 173);
        return (
          <text key={a.key} x={x + side * 9} y={low ? y + 22 : side ? y + 5 : y - 11} textAnchor={side < 0 ? "end" : side > 0 ? "start" : "middle"}>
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
          <li key={i} className={id ? "sx-ban" : "sx-ban none"} {...tip(name)}>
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
            <div className={p.championId === 0 ? "sx-card blank" : p.hovering ? "sx-card hovering" : "sx-card"} {...tip(p.championId ? name : "")}>
              {p.championId !== 0 && <Art key={p.championId} src={portraitOf(catalog, p.championId, "")} />}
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
