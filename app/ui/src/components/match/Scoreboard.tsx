import { tip } from "../../ui/Tips";
import type { CSSProperties } from "react";
import { pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { RiotId } from "../../generated/RiotId";
import { t, type TKey } from "../../i18n";
import { championImage, championName, kdaRatio, thousands } from "../../profile-format";
import { RankSlot, type SlotRank } from "./Ranks";
import GameIcon from "../GameIcon";
import { ordinal } from "../profile/score-format";
import { killParticipation, sideTotals, type OpenMatch } from "./match-data";
import { champOf, ChampFace, Items, nameOfPlayer, ScoreRing, SpellsRunes } from "./parts";

const OBJECTIVES = [
  ["towers", "game.obj.towers"],
  ["inhibitors", "game.obj.inhibitors"],
  ["dragons", "game.obj.dragons"],
  ["barons", "game.obj.barons"],
  ["heralds", "game.obj.heralds"],
  ["grubs", "game.obj.grubs"],
] as const satisfies readonly (readonly [string, TKey])[];

interface Props {
  open: OpenMatch;
  catalog: Catalog | null;
  onPlayer(id: RiotId): void;
  /** Rang actuel d'un joueur, par puuid. */
  rankOf(puuid: string): SlotRank;
}

function Side({ team, open, catalog, onPlayer, rankOf }: Props & { team: number }) {
  const { match, scores, puuid } = open;
  const players = match.participants.filter((p) => p.teamId === team);
  const totals = sideTotals(match, team);
  const info = match.teams.find((x) => x.teamId === team);
  const result = match.remake ? t("match.remake") : players[0]?.win ? t("match.win") : t("match.loss");
  const side = team === 100 ? t("match.blueTeam") : t("match.redTeam");
  const title = t("game.side", { result, side });
  // La teinte dit le résultat, jamais le côté : le côté est écrit.
  const tint = match.remake ? "" : players[0]?.win ? " win" : " loss";
  const maxDamage = Math.max(1, ...match.participants.map((p) => p.damage));
  const average = match.participants.reduce((n, p) => n + p.damage, 0) / Math.max(1, match.participants.length);
  const scored = Boolean(scores?.length);

  const row = (p: MatchParticipant) => {
    const score = scores?.find((s) => s.puuid === p.puuid);
    const kp = killParticipation(p, match);
    const full = p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : null;
    const mine = p.puuid === puuid;
    return (
      <tr key={p.puuid} className={mine ? "me" : undefined}>
        {scored && (
          <td className="gd-place">
            {score?.badge ? (
              <span className={`score-badge ${score.badge}`}>{t(score.badge === "mvp" ? "score.mvp" : "score.ace")}</span>
            ) : score ? (
              <span className="muted">{ordinal(score.rank)}</span>
            ) : null}
          </td>
        )}
        <th scope="row">
          <span className="gd-player">
            <ChampFace p={p} catalog={catalog} size={38} level />
            <SpellsRunes p={p} catalog={catalog} />
            <span className="gd-id">
              {full ? (
                <button
                  type="button"
                  className="gd-name"
                  aria-label={t("game.open", { name: full })}
                  onClick={() => onPlayer({ gameName: p.gameName, tagLine: p.tagLine })}
                >
                  {p.gameName}
                </button>
              ) : (
                <span className="gd-name">{nameOfPlayer(p, catalog)}</span>
              )}
              {mine && <span className="gd-you">{t("game.you")}</span>}
              <small className="gd-under">
                <span>{champOf(p, catalog)}</span>
                {p.tagLine && <span>#{p.tagLine}</span>}
                <RankSlot rank={rankOf(p.puuid)} />
              </small>
            </span>
          </span>
        </th>
        <td>
          <Items items={p.items} catalog={catalog} />
        </td>
        <td className="mono gd-two">
          <span>
            {p.kills} / {p.deaths} / {p.assists}
          </span>
          <small>
            {kdaRatio(p.kills, p.deaths, p.assists)} KDA{kp !== null && ` · ${pct(kp)}`}
          </small>
        </td>
        <td className="mono gd-two">
          <span>{p.cs}</span>
          <small>{thousands(p.gold)}</small>
        </td>
        <td className="mono">
          <span className="gd-dmg">
            <span>{thousands(p.damage)}</span>
            <span className="gd-bar" aria-hidden="true" {...tip(t("game.average", { n: thousands(Math.round(average)) }))}>
              <span className="fill" style={{ "--v": p.damage / maxDamage } as CSSProperties} />
              <span className="tick" style={{ left: `${(100 * average) / maxDamage}%` }} />
            </span>
          </span>
        </td>
        {scored && <td className="gd-score">{score && <ScoreRing score={score} size={32} />}</td>}
      </tr>
    );
  };

  return (
    <section className={`gd-side ${team === 100 ? "blue" : "red"}${tint}`} aria-label={title}>
      <div className="gd-banner">
        <h2>{title}</h2>
        {info && (
          <ul className="gd-objectives">
            {OBJECTIVES.map(([key, label]) => (
              <li key={key}>
                {t(label)} <strong className="mono">{info[key]}</strong>
              </li>
            ))}
          </ul>
        )}
        {info && info.bans.length > 0 && (
          <span className="gd-bans">
            <span aria-hidden="true">{t("game.bans")}</span>
            <ul aria-label={t("game.bans")}>
              {info.bans.map((id, i) => {
                const name = championName(catalog, id, "");
                return (
                  <li key={`${id}-${i}`} {...tip(name)}>
                    <GameIcon src={championImage(catalog, id, "")} fallback={<span aria-hidden="true">{name.slice(0, 2)}</span>} />
                    <span className="sr-only">{name}</span>
                  </li>
                );
              })}
            </ul>
          </span>
        )}
        <span className="gd-totals mono">
          {totals.kills} / {totals.deaths} / {totals.assists} · {t("match.gold")} {thousands(totals.gold)}
        </span>
      </div>
      <table>
        <caption className="sr-only">{title}</caption>
        {/* L'en-tête n'est que lu : les largeurs des colonnes sont posées ici. */}
        <colgroup>
          {scored && <col className="c-place" />}
          <col />
          <col className="c-items" />
          <col className="c-kda" />
          <col className="c-cs" />
          <col className="c-dmg" />
          {scored && <col className="c-score" />}
        </colgroup>
        <thead className="sr-only">
          <tr>
            {scored && <th scope="col">{t("game.col.place")}</th>}
            <th scope="col">{t("match.player")}</th>
            <th scope="col">{t("match.items")}</th>
            <th scope="col">{t("game.col.kdaKp")}</th>
            <th scope="col">{t("game.col.csGold")}</th>
            <th scope="col">{t("match.damage")}</th>
            {scored && <th scope="col">{t("score.title")}</th>}
          </tr>
        </thead>
        <tbody>{players.map(row)}</tbody>
      </table>
    </section>
  );
}

export function Compare({ open }: { open: OpenMatch }) {
  const blue = sideTotals(open.match, 100);
  const red = sideTotals(open.match, 200);
  // La couleur d'un chiffre est celle du résultat de son équipe.
  const won = (team: number) => (open.match.participants.find((p) => p.teamId === team)?.win ? "win" : "loss");
  const tone = (team: number) => (open.match.remake ? undefined : won(team));
  const cells: [TKey, string, string][] = [
    ["game.compare.kills", String(blue.kills), String(red.kills)],
    ["game.compare.gold", thousands(blue.gold), thousands(red.gold)],
    ["game.compare.damage", thousands(blue.damage), thousands(red.damage)],
  ];
  // La vision manque sur les parties anciennes : la case disparaît plutôt que d'afficher 0.
  if (blue.vision !== null && red.vision !== null) cells.push(["game.compare.vision", String(blue.vision), String(red.vision)]);
  return (
    <ul className="gd-compare" aria-label={t("game.compare")}>
      {cells.map(([label, a, b]) => (
        <li key={label}>
          <span className="gd-compare-label">{t(label)}</span>
          <span className="mono">
            <strong className={tone(100)}>{a}</strong>
            <span className="sr-only"> ({t("match.blueTeam")})</span> <span className="muted">{t("game.versus")}</span>{" "}
            <strong className={tone(200)}>{b}</strong>
            <span className="sr-only"> ({t("match.redTeam")})</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Scoreboard(props: Props) {
  return (
    <>
      <Side {...props} team={100} />
      <Side {...props} team={200} />
    </>
  );
}
