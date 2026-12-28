import { numberFormat } from "../i18n";
import { tip } from "../ui/Tips";
import type { PlayerTag } from "../generated/PlayerTag";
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
import { entryOf, teamWinRate } from "../components/selection/estimate";
import { Bans } from "../components/selection/Teams";
import DamageMix, { type Mixes } from "./DamageMix";
import RoleIcon from "../components/tierlist/RoleIcon";

interface ColumnProps {
  draft: Draft;
  side: "mine" | "theirs";
  catalog: Catalog | null;
  entries: TierEntry[];
  /** Adversaire de voie. */
  versus?: number | null;
  /** Types de dégâts des champions ; rien sans eux. */
  mixes?: Mixes | null;
}

/** Une équipe : cinq bandes illustrées, de haut en bas, comme dans le client. */
export function TeamColumn({ draft, side, catalog, entries, versus, mixes }: ColumnProps) {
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
          <Seat key={i} pick={p} index={i} turn={p.me && draft.myTurn === true} catalog={catalog} entries={entries} versus={p.championId !== 0 && p.championId === versus} />
        ))}
      </ul>
      <Bans ids={side === "mine" ? draft.allyBans : draft.enemyBans} label={side === "mine" ? "draft.bansMine" : "draft.bansTheirs"} cls={side} catalog={catalog} />
    </section>
  );
}

/** Les étiquettes qui tiennent ; les autres dans la bulle de « +n ». */
function Tags({ tags, room }: { tags: PlayerTag[]; room: number }) {
  const say = ({ kind, value, games }: PlayerTag) => t(`draftTagTip.${kind}`, { v: numberFormat({ maximumFractionDigits: 1 }).format(value), games });
  const rest = tags.slice(room);
  return (
    <>
      {tags.slice(0, room).map((tag) => (
        <span key={tag.kind} className={`dr-tag ${tag.kind}`} {...tip(say(tag))}>
          {t(`draftTag.${tag.kind}`)}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="dr-tag more" {...tip(rest.map((tag) => `${t(`draftTag.${tag.kind}`)} : ${say(tag)}`).join("\n"))}>
          +{rest.length}
        </span>
      )}
    </>
  );
}

function Seat({ pick: p, index, turn, catalog, entries, versus }: { pick: DraftPick; index: number; turn: boolean; catalog: Catalog | null; entries: TierEntry[]; versus: boolean }) {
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
        {(p.familiarity !== undefined || (p.tags?.length ?? 0) > 0) && (
          <span className="dr-tags">
            {p.familiarity && <span className="dr-tag">{t(p.familiarity === "firstTime" ? "draft.firstTime" : "draft.rare")}</span>}
            <Tags tags={p.tags ?? []} room={p.familiarity ? 0 : 1} />
          </span>
        )}
      </span>
      {entry && (
        <b className={`dr-grade g-${entry.grade.toLowerCase().replace("+", "plus")}`}>
          <span className="sr-only">Tier </span>
          {entry.grade}
        </b>
      )}
    </li>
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
