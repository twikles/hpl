import { tip } from "../../ui/Tips";
import { useEffect, useState, type CSSProperties } from "react";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import {
  championImage,
  championName,
  csPerMin,
  duration,
  kdaRatio,
  queueName,
  since,
} from "../../profile-format";
import { t } from "../../i18n";
import type { PlayerScore } from "../../generated/PlayerScore";
import ScoreChip from "./ScoreChip";
import GameIcon from "../GameIcon";

type Outcome = "win" | "loss" | "remake";

const OUTCOME_TEXT: Record<Outcome, string> = {
  win: t("match.win"),
  loss: t("match.loss"),
  remake: t("match.remake"),
};

function outcome(m: MatchSummary, p: MatchParticipant): Outcome {
  return m.remake ? "remake" : p.win ? "win" : "loss";
}

function Items({ items, catalog }: { items: number[]; catalog: Catalog | null }) {
  return (
    <span className="items">
      {items.map((id, i) => {
        const name = catalog?.itemNames[id] ?? (id ? t("match.unknownItem") : "");
        return (
          <span
            key={i}
            className={`item${i === 6 ? " trinket" : ""}${id ? "" : " slot-empty"}`}
            {...tip(name || undefined)}
          >
            {id ? <GameIcon src={catalog?.itemIcons[id]} fallback={initials(name)} /> : null}
            {name && <span className="sr-only">{name}</span>}
          </span>
        );
      })}
    </span>
  );
}

function Spells({ p, catalog }: { p: MatchParticipant; catalog: Catalog | null }) {
  const icon = (map: Record<number, string> | undefined, names: Record<number, string> | undefined, id: number) => (
    <span className="mini-icon" {...tip(names?.[id])}>
      <GameIcon src={map?.[id]} fallback="" />
    </span>
  );
  return (
    <span className="loadout" aria-hidden="true">
      {icon(catalog?.spellIcons, catalog?.spellNames, p.spells[0])}
      {icon(catalog?.runeIcons, catalog?.runeNames, p.keystone)}
      {icon(catalog?.spellIcons, catalog?.spellNames, p.spells[1])}
      {icon(catalog?.runeIcons, catalog?.runeNames, p.secondaryStyle)}
    </span>
  );
}

interface Props {
  match: MatchSummary;
  puuid: string;
  catalog: Catalog | null;
  index: number;
  /** Notes des joueurs de la partie ; absentes avec un ancien serveur. */
  scores?: PlayerScore[];
  /** Ouvre le détail de la partie. */
  onOpen(): void;
}

/** Une partie de la liste : un bouton qui ouvre son détail. */
export default function MatchRow({ match, puuid, catalog, index, scores, onOpen }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const p = match.participants.find((x) => x.puuid === puuid);
  if (!p) return null;
  const o = outcome(match, p);
  const name = championName(catalog, p.championId, p.championName);
  const mine = scores?.find((x) => x.puuid === puuid);
  return (
    <li className={`match ${o}`} style={{ "--i": Math.min(index, 12) } as CSSProperties}>
      <button type="button" className="match-sum" data-match={match.matchId} onClick={onOpen}>
        <span className="m-accent" aria-hidden="true" />
        <span className="m-result">
          <span className="m-out">{OUTCOME_TEXT[o]}</span>
          <span className="m-queue">{queueName(match.queueId)}</span>
          <span className="m-when mono">
            {since(match.gameCreation, now)} · {duration(match.durationS)}
          </span>
        </span>
        <span className="m-champ">
          <span className="champ-sq">
            <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={initials(name)} />
            <span className="lvl mono">{p.championLevel}</span>
          </span>
          <Spells p={p} catalog={catalog} />
        </span>
        <span className="m-kda">
          <span className="mono k">
            {p.kills} <span className="muted">/</span> <span className="d">{p.deaths}</span>{" "}
            <span className="muted">/</span> {p.assists}
          </span>
          <span className="mono muted">{kdaRatio(p.kills, p.deaths, p.assists)} KDA</span>
        </span>
        <span className="m-cs mono">
          <span>{p.cs} CS</span>
          {o !== "remake" && <span className="muted">{csPerMin(p.cs, match.durationS)}/min</span>}
        </span>
        <span className="m-score">{mine && o !== "remake" && <ScoreChip score={mine} />}</span>
        <Items items={p.items} catalog={catalog} />
        <span className="m-name sr-only">{name}</span>
        <span className="chev" aria-hidden="true" />
      </button>
    </li>
  );
}
