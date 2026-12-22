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
  thousands,
} from "../../profile-format";
import { t } from "../../i18n";
import type { PlayerScore } from "../../generated/PlayerScore";
import ExtendedStats from "./ExtendedStats";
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

function Items({ items, catalog, small }: { items: number[]; catalog: Catalog | null; small?: boolean }) {
  return (
    <span className={`items${small ? " small" : ""}`}>
      {items.map((id, i) => {
        const name = catalog?.itemNames[id] ?? (id ? `#${id}` : "");
        return (
          <span
            key={i}
            className={`item${i === 6 ? " trinket" : ""}${id ? "" : " slot-empty"}`}
            title={name || undefined}
          >
            {id ? <GameIcon src={catalog?.itemIcons[id]} fallback={initials(name)} /> : null}
          </span>
        );
      })}
    </span>
  );
}

function Spells({ p, catalog }: { p: MatchParticipant; catalog: Catalog | null }) {
  const icon = (map: Record<number, string> | undefined, names: Record<number, string> | undefined, id: number) => (
    <span className="mini-icon" title={names?.[id]}>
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

function Team({
  match,
  team,
  me,
  catalog,
  maxDamage,
  selected,
  onSelect,
  scores,
}: {
  match: MatchSummary;
  team: number;
  me: string;
  catalog: Catalog | null;
  maxDamage: number;
  selected: string;
  onSelect(puuid: string): void;
  scores?: PlayerScore[];
}) {
  const players = match.participants.filter((p) => p.teamId === team);
  const won = players[0]?.win ?? false;
  const res = match.remake ? OUTCOME_TEXT.remake : won ? OUTCOME_TEXT.win : OUTCOME_TEXT.loss;
  return (
    <div className={`team ${match.remake ? "remake" : won ? "win" : "loss"}`}>
      <div className="team-head label">
        <span>{team === 100 ? t("match.blueTeam") : t("match.redTeam")}</span>
        <span className="team-res">{res}</span>
      </div>
      <table>
        <thead className="sr-only">
          <tr>
            <th>{t("match.player")}</th>
            <th>KDA</th>
            <th>{t("match.items")}</th>
            <th>{t("match.damage")}</th>
            <th>{t("match.gold")}</th>
            <th>{t("match.cs")}</th>
            {scores && <th>{t("score.title")}</th>}
          </tr>
        </thead>
        <tbody>
          {players.map((p) => {
            const name = championName(catalog, p.championId, p.championName);
            return (
              <tr key={p.puuid} className={p.puuid === me ? "me" : undefined}>
                <td>
                  <span className="t-player">
                    <span className="champ-sq xs" title={name}>
                      <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={initials(name)} />
                    </span>
                    <span className="t-id">
                      <button
                        type="button"
                        className="t-name t-pick"
                        aria-pressed={p.puuid === selected}
                        onClick={() => onSelect(p.puuid)}
                      >
                        {p.gameName || name}
                      </button>
                      {p.tagLine && <span className="muted mono">#{p.tagLine}</span>}
                    </span>
                  </span>
                </td>
                <td className="mono t-kda">
                  {p.kills}/{p.deaths}/{p.assists}
                </td>
                <td>
                  <Items items={p.items} catalog={catalog} small />
                </td>
                <td className="mono">
                  <span className="t-dmg">
                    <span>{thousands(p.damage)}</span>
                    <span className="dmg-bar" aria-hidden="true">
                      <span
                        style={
                          {
                            "--v": maxDamage ? p.damage / maxDamage : 0,
                          } as CSSProperties
                        }
                      />
                    </span>
                  </span>
                </td>
                <td className="mono muted">{thousands(p.gold)}</td>
                <td className="mono muted">{p.cs}</td>
                {scores && <td>{scores.find((x) => x.puuid === p.puuid) ? <ScoreChip score={scores.find((x) => x.puuid === p.puuid)!} /> : null}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface Props {
  match: MatchSummary;
  puuid: string;
  catalog: Catalog | null;
  index: number;
  /** Notes des joueurs de la partie ; absentes avec un ancien serveur. */
  scores?: PlayerScore[];
}

/** Une partie : résumé cliquable, détail des deux équipes une fois ouvert. */
export default function MatchRow({ match, puuid, catalog, index, scores }: Props) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const p = match.participants.find((x) => x.puuid === puuid);
  if (!p) return null;
  const o = outcome(match, p);
  const name = championName(catalog, p.championId, p.championName);
  const maxDamage = Math.max(...match.participants.map((x) => x.damage));
  const mine = scores?.find((x) => x.puuid === puuid);
  const shown = match.participants.find((x) => x.puuid === picked) ?? p;
  const detailId = `detail-${match.matchId}`;
  return (
    <li className={`match ${o}${open ? " open" : ""}`} style={{ "--i": Math.min(index, 12) } as CSSProperties}>
      <button
        type="button"
        className="match-sum"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={() => setOpen((v) => !v)}
      >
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
          <span className="muted">{csPerMin(p.cs, match.durationS)}/min</span>
        </span>
        <span className="m-score">{mine && <ScoreChip score={mine} />}</span>
        <Items items={p.items} catalog={catalog} />
        <span className="m-name sr-only">{name}</span>
        <span className="chev" aria-hidden="true" />
      </button>
      {open && (
        <div className="match-detail" id={detailId}>
          <Team match={match} team={100} me={puuid} catalog={catalog} maxDamage={maxDamage} selected={shown.puuid} onSelect={setPicked} scores={scores} />
          <Team match={match} team={200} me={puuid} catalog={catalog} maxDamage={maxDamage} selected={shown.puuid} onSelect={setPicked} scores={scores} />
          <div className="ext-wrap" aria-live="polite">
            <div className="label">{t("extstats.for", { name: shown.gameName || championName(catalog, shown.championId, shown.championName) })}</div>
            <ExtendedStats player={shown} catalog={catalog} />
          </div>
        </div>
      )}
    </li>
  );
}
