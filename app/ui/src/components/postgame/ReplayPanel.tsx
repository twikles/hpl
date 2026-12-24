// À côté de la carte : l'instant, le face à face, puis moments, événements ou joueurs.
import { Fragment, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { initials, nameOr } from "../../format";
import { t, type TKey } from "../../i18n";
import { championImage, duration, thousands } from "../../profile-format";
import GameIcon from "../GameIcon";
import { signed } from "../match/GoldCurves";
import { champOf, Pic } from "../match/parts";
import { duelTip, nextTime, whyItMattered } from "./coach";
import { facing, type Moment } from "./moments";
import { endOf, inventory, lastMinute, minuteAt } from "./replay";
import { words } from "./words";

const TABS = ["moments", "feed", "players"] as const;
const FIGURES = ["gold", "cs", "xp", "damage"] as const;

interface Props {
  match: MatchSummary;
  data: MatchTimeline;
  catalog: Catalog | null;
  gold: number[];
  found: Moment[] | null;
  atMs: number;
  me: number;
  followed: number;
  onFollow: (player: number) => void;
  onSeek: (atMs: number) => void;
}

export default function ReplayPanel({ match, data, catalog, gold, found, atMs, me, followed, onFollow, onSeek }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("moments");
  const team = match.participants[me]!.teamId;
  const minute = minuteAt(atMs, gold.length, endOf(gold.length, match.durationS));
  const name = (i: number) => champOf(match.participants[i]!, catalog);
  const face = (i: number) => {
    const p = match.participants[i]!;
    return (
      <span className={`pg-mini${p.teamId === team ? "" : " enemy"}`}>
        <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span aria-hidden="true">{initials(name(i))}</span>} />
      </span>
    );
  };
  const events = data.events;
  const done = (events?.kills ?? []).filter((k) => atMs >= k.atMs && k.killer !== null);
  const ours = done.filter((k) => match.participants[k.killer!]!.teamId === team).length;
  const lead = gold[minute]!;
  const foe = facing(match, followed);
  const mine = facing(match, me);
  const sides = foe === null ? [followed] : [followed, foe];
  const game = { match, data, me, name };
  const tip = events && followed === me ? duelTip(game, atMs) : null;
  const value = (key: (typeof FIGURES)[number], i: number) => data[key]?.[i]?.[minute];
  const feed = [
    ...lastMinute(events?.kills ?? [], atMs).map((k) => ({
      atMs: k.atMs,
      faces: k.killer === null ? [k.victim] : [k.killer, k.victim],
      text: k.killer === null ? t("postgame.feed.executed", { champion: name(k.victim) }) : t("postgame.feed.kill", { killer: name(k.killer), victim: name(k.victim) }),
    })),
    ...lastMinute(events?.objectives ?? [], atMs).map((o) => ({
      atMs: o.atMs,
      faces: [] as number[],
      text: t(o.teamId === team ? "postgame.feed.ours" : "postgame.feed.theirs", { objective: t(`postgame.objective.${o.kind}` as TKey) }),
    })),
  ].sort((a, b) => a.atMs - b.atMs);

  return (
    <div className="pg-panel">
      <p className="pg-now">
        <strong>{duration(atMs / 1000)}</strong>
        {events && <span>{t("postgame.score", { ours, theirs: done.length - ours })}</span>}
        <span className={lead >= 0 ? "good" : "bad"}>{t("postgame.lead", { n: signed(lead) })}</span>
      </p>

      <div className="pg-versus">
        <div className="pg-who" role="group" aria-label={t("postgame.followWho")}>
          <button type="button" className="seg" aria-pressed={followed === me} onClick={() => onFollow(me)}>
            {t("postgame.me")}
          </button>
          {mine !== null && (
            <button type="button" className="seg" aria-pressed={followed === mine} onClick={() => onFollow(mine)}>
              {t("postgame.foe")}
            </button>
          )}
        </div>
        <table aria-label={t("postgame.versus")}>
          <thead>
            <tr>
              <td />
              {sides.map((i) => (
                <th key={i} scope="col">
                  {face(i)}
                  <span>{name(i)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FIGURES.filter((key) => value(key, followed) !== undefined).map((key) => (
              <tr key={key}>
                <th scope="row">{t(`duel.${key}` as TKey)}</th>
                {sides.map((i) => (
                  <td key={i}>{thousands(value(key, i) ?? 0)}</td>
                ))}
              </tr>
            ))}
            <tr className="pg-held">
              <th scope="row">{t("postgame.items")}</th>
              {sides.map((i) => (
                <td key={i}>
                  <span>
                    {inventory(data.items[i] ?? [], atMs, catalog?.itemFrom ?? {}).map((id, n) => (
                      <Pic key={n} src={catalog?.itemIcons[id]} name={nameOr(catalog?.itemNames, id)} />
                    ))}
                  </span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
        {tip && <p className="pg-tip">{tip}</p>}
      </div>

      <div className="pg-tabs" role="group" aria-label={t("postgame.show")}>
        {TABS.map((id) => (
          <button key={id} type="button" className="seg" aria-pressed={tab === id} onClick={() => setTab(id)}>
            {t(`postgame.tab.${id}` as TKey)}
          </button>
        ))}
      </div>
      {/* Seule cette partie défile quand la fenêtre est basse. */}
      <div className="pg-pane" tabIndex={0} role="region" aria-label={t(`postgame.tab.${tab}` as TKey)}>
        {tab === "moments" &&
          (!found || found.length === 0 ? (
            <p className="muted">{t(found ? "postgame.noMoment" : "postgame.noEvents")}</p>
          ) : (
            <div className="pg-list" role="group" aria-label={t("postgame.moments")}>
              {found.map((m) => {
                const said = words(m, match, catalog);
                const open = atMs === m.atMs;
                const why = open ? whyItMattered(game, m) : null;
                return (
                  <Fragment key={m.atMs}>
                    <button type="button" className="pg-moment" aria-pressed={open} onClick={() => onSeek(m.atMs)}>
                      <span className="muted">{duration(m.atMs / 1000)}</span>
                      <span>
                        <strong>{said.title}</strong>
                        <span className={m.good ? "good" : "bad"}>{t(m.good ? "postgame.good" : "postgame.bad")}</span>
                      </span>
                    </button>
                    {open && (
                      <div className="pg-detail">
                        <p className="muted">{said.text}</p>
                        {why && <p>{why}</p>}
                        <p className="pg-advice">{nextTime(game, m)}</p>
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
          ))}
        {tab === "feed" &&
          (feed.length === 0 ? (
            <p className="muted">{t("postgame.feed.none")}</p>
          ) : (
            <ul className="pg-feed">
              {feed.map((e, n) => (
                <li key={n}>
                  <span className="muted">{duration(e.atMs / 1000)}</span>
                  <span aria-hidden="true">
                    {e.faces.map((i) => (
                      <Fragment key={i}>{face(i)}</Fragment>
                    ))}
                  </span>
                  <span>{e.text}</span>
                </li>
              ))}
            </ul>
          ))}
        {tab === "players" && (
          <div className="pg-teams">
            {[team, team === 100 ? 200 : 100].map((side) => (
              <ul key={side} aria-label={t(side === team ? "postgame.ourTeam" : "postgame.theirTeam")}>
                {match.participants.map((p, i) =>
                  p.teamId !== side ? null : (
                    <li key={i}>
                      <button type="button" aria-pressed={followed === i} onClick={() => onFollow(i)}>
                        {face(i)}
                        <span>{i === me ? t("postgame.pinYou", { champion: name(i) }) : name(i)}</span>
                        <b>{thousands(data.gold?.[i]?.[minute] ?? 0)}</b>
                      </button>
                    </li>
                  ),
                )}
              </ul>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
