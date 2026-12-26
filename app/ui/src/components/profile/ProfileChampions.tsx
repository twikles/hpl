import { Fragment, useEffect, useId, useState } from "react";
import { useBridge } from "../../bridge";
import { initials, pct, toned } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { SeasonStats } from "../../generated/SeasonStats";
import { t, type TKey, numberFormat } from "../../i18n";
import { championImage, championName, thousands } from "../../profile-format";
import GameIcon from "../GameIcon";
import Icon from "../Icon";
import ChampionGames from "./ChampionGames";
import { championTable, type ChampionLine } from "./profile-data";

type Sort = "games" | "winRate" | "kda";
const one = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rate = (l: { wins: number; games: number }) => l.wins / Math.max(1, l.games);
const BY: Record<Sort, (l: ChampionLine) => number> = { games: (l) => l.games, winRate: rate, kda: (l) => l.kda };

/** La saison ne garde que champion, résultat, KDA et sbires : le reste est « — ». */
const fromSeason = (s: SeasonStats): { all: ChampionLine; rows: ChampionLine[] } => {
  const unknown = { damageMin: Number.NaN, goldMin: Number.NaN, score: null, last: [] };
  const rows = s.champions.map((c) => ({
    championId: c.championId,
    championName: c.championName,
    games: c.games,
    wins: c.wins,
    kda: c.kda,
    csMin: c.csPerMin,
    ...unknown,
  }));
  return { all: { championId: 0, championName: "", games: s.games, wins: s.wins, kda: s.kda, csMin: Number.NaN, ...unknown }, rows };
};

interface Props {
  puuid: string;
  matches: MatchSummary[];
  scores: MatchScores[];
  /** File match-v5 du bilan de saison ; `null` = toutes les files de la Faille. */
  seasonQueue: number | null;
  /** La saison est-elle comparable aux filtres en cours (pas de voie choisie) ? */
  seasonAllowed: boolean;
  catalog: Catalog | null;
  onOpen?(match: MatchSummary): void;
}

/** Onglet « Champions » : parties chargées, ou la saison quand le serveur l'a déjà importée. */
export default function ProfileChampions({ puuid, matches, scores, seasonQueue, seasonAllowed, catalog, onOpen }: Props) {
  const bridge = useBridge();
  const [sort, setSort] = useState<Sort>("games");
  const [open, setOpen] = useState<number | null>(null);
  const panel = useId();
  const [wantSeason, setSeason] = useState(false);
  const [stats, setStats] = useState<SeasonStats | null>(null);
  // Lecture seule : ce que le serveur a déjà, sans jamais demander d'import (appels Riot).
  useEffect(() => setStats(null), [puuid, seasonQueue]);
  useEffect(() => {
    let alive = true;
    bridge
      .getSeasonStats(puuid, seasonQueue)
      .then((s) => alive && setStats(s))
      .catch((err: unknown) => console.error("get_season_stats", err));
    return () => {
      alive = false;
    };
  }, [bridge, puuid, seasonQueue]);

  const hasSeason = seasonAllowed && stats !== null && stats.games > 0;
  const season = hasSeason && wantSeason;
  const table = season ? fromSeason(stats!) : championTable(matches, scores, puuid);
  const rows = [...table.rows].sort((a, b) => BY[sort](b) - BY[sort](a) || b.games - a.games);
  const num = (v: number, f: (n: number) => string) => (Number.isFinite(v) ? f(v) : "—");

  const head = (id: Sort, label: TKey) => (
    <th scope="col" className="num" aria-sort={sort === id ? "descending" : undefined}>
      <button type="button" onClick={() => setSort(id)}>
        {t(label)}
        {sort === id && <Icon name="chevronDown" size={11} />}
      </button>
    </th>
  );
  const row = (l: ChampionLine, index: number | null) => {
    const name = index === null ? t("profile.champs.all") : championName(catalog, l.championId, l.championName);
    const unfolded = index !== null && open === l.championId;
    const face = (
      <>
        {index !== null && (
          <span className="pch-icon">
            <GameIcon src={championImage(catalog, l.championId, l.championName)} fallback={<span aria-hidden="true">{initials(name)}</span>} />
          </span>
        )}
        {name}
      </>
    );
    const line = (
      <tr>
        <td className="num mono muted">{index}</td>
        <th scope="row">
          {index === null ? (
            <span className="pch-name">{face}</span>
          ) : (
            <button
              type="button"
              className="pch-name"
              aria-expanded={unfolded}
              aria-controls={unfolded ? `${panel}${l.championId}` : undefined}
              onClick={() => setOpen(unfolded ? null : l.championId)}
            >
              {face}
              <span className="pch-caret" aria-hidden="true" />
            </button>
          )}
        </th>
        <td className="num mono">{l.games}</td>
        <td className="num mono">
          <span className={rate(l) < 0.5 && toned(l.games) ? "wr-pill low" : "wr-pill"}>{pct(rate(l))}</span>
          <small>
            {t("rank.wins", { n: l.wins })} {t("rank.losses", { n: l.games - l.wins })}
          </small>
        </td>
        <td className="num mono">{two.format(l.kda)}</td>
        <td className="num mono">{num(l.csMin, (v) => one.format(v))}</td>
        <td className="num mono">{num(l.damageMin, (v) => thousands(Math.round(v)))}</td>
        <td className="num mono">{num(l.goldMin, (v) => String(Math.round(v)))}</td>
        <td className="num mono">{l.score === null ? "—" : Math.round(l.score)}</td>
        <td>
          <span className="pch-last">
            {l.last.map((win, i) => (
              <span key={i} className={win ? "win" : "loss"}>
                {t(win ? "profile.champs.w" : "profile.champs.l")}
              </span>
            ))}
          </span>
        </td>
      </tr>
    );
    return (
      <Fragment key={index === null ? "all" : l.championId}>
        {line}
        {unfolded && (
          <tr className="pch-open">
            <td colSpan={10} id={`${panel}${l.championId}`}>
              <ChampionGames
                name={name}
                games={matches.filter((m) => !m.remake && m.participants.some((p) => p.puuid === puuid && p.championId === l.championId))}
                puuid={puuid}
                onOpen={onOpen}
              />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <section className="dbox pchamps">
      <div className="pchamps-head">
        <h2 className="sr-only">{season ? t("profile.champs.season") : t("profile.champs.recent", { n: table.all?.games ?? 0 })}</h2>
        {hasSeason && (
          <div className="dpills" role="group" aria-label={t("profile.champs.source")}>
            <button type="button" aria-pressed={!season} onClick={() => setSeason(false)}>
              {t("profile.champs.sourceRecent")}
            </button>
            <button type="button" aria-pressed={season} onClick={() => setSeason(true)}>
              {t("profile.champs.sourceSeason")}
            </button>
          </div>
        )}
      </div>
      {table.rows.length === 0 ? (
        <p className="dbox-empty">{t("history.filter.none")}</p>
      ) : (
        <div className="pchamps-scroll">
          <table>
            <caption className="sr-only">{t("profile.champs.table")}</caption>
            <thead>
              <tr>
                <th scope="col" className="num">
                  <span className="sr-only">{t("ladder.col.rank")}</span>
                </th>
                <th scope="col">{t("profile.champs.champion")}</th>
                {head("games", "profile.champs.games")}
                {head("winRate", "profile.champs.winRate")}
                {head("kda", "profile.champs.kda")}
                <th scope="col" className="num">{t("profile.champs.cs")}</th>
                <th scope="col" className="num">{t("profile.champs.damage")}</th>
                <th scope="col" className="num">{t("profile.champs.gold")}</th>
                <th scope="col" className="num">{t("score.title")}</th>
                <th scope="col">{t("profile.champs.last")}</th>
              </tr>
            </thead>
            <tbody>
              {row(table.all, null)}
              {rows.map((l, i) => row(l, i + 1))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
