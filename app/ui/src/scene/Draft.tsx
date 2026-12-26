import { tip } from "../ui/Tips";
import type { CSSProperties, ReactNode } from "react";
import { pct, ROLE_LABEL } from "../format";
import type { Catalog } from "../generated/Catalog";
import type { Draft } from "../generated/Draft";
import type { DraftPick } from "../generated/DraftPick";
import type { TierEntry } from "../generated/TierEntry";
import { t, type TKey } from "../i18n";
import { championName } from "../profile-format";
import Art from "../components/home/dash/Art";
import { centeredOf } from "../components/home/dash/dash-data";
import Info from "../components/page/Info";
import { entryOf, teamWinRate, type Phases } from "../components/selection/estimate";
import { Bans } from "../components/selection/Teams";
import DamageMix, { type Mixes } from "./DamageMix";
import RoleIcon from "../components/tierlist/RoleIcon";

interface ColumnProps {
  draft: Draft;
  side: "mine" | "theirs";
  catalog: Catalog | null;
  entries: TierEntry[];
  /** Adversaire du duel, et de quoi en changer d'un clic. */
  versus?: number | null;
  onVersus?(championId: number): void;
  /** Types de dégâts des champions ; rien sans eux. */
  mixes?: Mixes | null;
}

/** Une équipe : cinq bandes illustrées, de haut en bas, comme dans le client. */
export function TeamColumn({ draft, side, catalog, entries, versus, onVersus, mixes }: ColumnProps) {
  const picks = side === "mine" ? draft.allies : draft.enemies;
  const rate = teamWinRate(picks, entries);
  const mine = teamWinRate(draft.allies, entries);
  const theirs = teamWinRate(draft.enemies, entries);
  const label: TKey = side === "mine" ? "draft.mine" : "draft.theirs";
  return (
    <section className={`dr-team ${side}`}>
      <header>
        <h2>{t(label)}</h2>
        {!(mine && theirs) && side === "mine" && <span className="sr-only">{t("draft.estimateNone")}</span>}
        {rate && (
          <span>
            {pct(rate.winRate)}
            {side === "mine" && <Info text={`${t("draft.estimateTitle")} : ${theirs ? t("draft.estimateNote", { mine: rate.champions, theirs: theirs.champions }) : t("draft.estimateNone")}`} />}
          </span>
        )}
      </header>
      {mixes && <DamageMix picks={picks} mixes={mixes} />}
      <ul aria-label={t(label)}>
        {picks.map((p, i) => (
          <Seat key={i} pick={p} index={i} turn={p.me && draft.myTurn === true} catalog={catalog} entries={entries} versus={p.championId !== 0 && p.championId === versus} onVersus={onVersus} />
        ))}
      </ul>
      <Bans ids={side === "mine" ? draft.allyBans : draft.enemyBans} label={side === "mine" ? "draft.bansMine" : "draft.bansTheirs"} cls={side} catalog={catalog} />
    </section>
  );
}

function Seat({ pick: p, index, turn, catalog, entries, versus, onVersus }: { pick: DraftPick; index: number; turn: boolean; catalog: Catalog | null; entries: TierEntry[]; versus: boolean; onVersus?(championId: number): void }) {
  const entry = p.championId ? entryOf(p, entries) : undefined;
  const cls = [p.me && "me", p.hovering && "hovering", p.championId === 0 && "blank", turn && "turn", versus && "versus"].filter(Boolean).join(" ");
  return (
    <li className={cls || undefined} style={{ "--i": index } as CSSProperties}>
      {p.championId !== 0 && <Art key={p.championId} src={centeredOf(catalog, p.championId, "")} />}
      <span className="dr-seat">
        <strong className={p.championId ? undefined : "sr-only"}>{p.championId ? championName(catalog, p.championId, "") : t("draft.empty")}</strong>
        <small>
          {p.role && (
            <>
              <RoleIcon role={p.role} /> {ROLE_LABEL[p.role]}
            </>
          )}
          {turn ? <em>{t("draft.yourTurn")}</em> : p.hovering && <em>{t("draft.hovering")}</em>}
        </small>
      </span>
      {entry && (
        <b className={`dr-grade g-${entry.grade.toLowerCase().replace("+", "plus")}`}>
          <span className="sr-only">Tier </span>
          {entry.grade}
        </b>
      )}
      {onVersus && p.championId !== 0 && (
        <button type="button" className="dr-hit" aria-pressed={versus} aria-label={`${t("draft.vs")} ${championName(catalog, p.championId, "")}`} onClick={() => onVersus(p.championId)} />
      )}
    </li>
  );
}

const PHASES = [
  { key: "early", label: "draft.early" },
  { key: "mid", label: "draft.midGame" },
  { key: "late", label: "draft.late" },
] as const satisfies readonly { key: keyof Phases; label: TKey }[];
/** Sous un demi-point d'écart, aucune équipe n'est devant. */
const EVEN = 0.005;

/** Début, milieu et fin de partie : l'équipe devant à chaque moment. */
export function TeamsPhases({ mine, theirs }: { mine: Phases | null; theirs: Phases | null }) {
  if (!mine || !theirs) return <p className="ph-none">{t("draft.estimateNone")}</p>;
  return (
    <dl className="ph" aria-label={t("draft.phases")}>
      {PHASES.map(({ key, label }) => {
        const gap = mine[key] - theirs[key];
        const side = Math.abs(gap) < EVEN ? null : gap > 0 ? "mine" : "theirs";
        return (
          <div key={key} className={side ?? undefined} {...tip(t("draft.phaseNote", { mine: pct(mine[key]), theirs: pct(theirs[key]) }))}>
            <dt>{t(label)}</dt>
            <dd>{t(side === "mine" ? "draft.mine" : side === "theirs" ? "draft.theirs" : "draft.even")}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Un groupe d'icônes titré du résumé. */
export function Group({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `bp-group ${className}` : "bp-group"}>
      <h3>{title}</h3>
      {children}
    </div>
  );
}
