import { useEffect, useState, type FormEvent } from "react";
import { useBridge } from "../../bridge";
import { count, initials, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RankedEntry } from "../../generated/RankedEntry";
import type { RiotId } from "../../generated/RiotId";
import { t, dateFormat, numberFormat, plural } from "../../i18n";
import { championImage, championName, parseRiotId, profileErrorText, queueName, rankLabel, winRate } from "../../profile-format";
import { useScene } from "../../scene/store";
import Versus, { type VersusSide } from "../../scene/Versus";
import { centeredOf } from "../home/dash/dash-data";
import GameIcon from "../GameIcon";
import EmptyBox from "../page/EmptyBox";
import { average, gamesOf, type Game, type MetricId } from "../profile/tiles-format";
import { usePlayerHistory } from "../profile/usePlayerHistory";
import { readRecent, sameId } from "../search/recent";
import Select from "../Select";
import CompareTable, { type Cell, type CompareRow } from "./CompareTable";
import { together, type Together } from "./together";

/** Au-delà, plus de parties ne sont pas demandées : chacune peut coûter un appel Riot. */
const LOADED_MAX = 100;
const SHOWN_MAX = 20;
const DASH: Cell = { value: null, text: null };
const one = numberFormat({ maximumFractionDigits: 1 });
const two = numberFormat({ maximumFractionDigits: 2 });
const day = dateFormat({ day: "numeric", month: "short", year: "numeric" });
const label = (id: RiotId) => `${id.gameName}#${id.tagLine}`;

export type Pair = [RiotId, RiotId] | null;

interface Props {
  catalog: Catalog | null;
  me: RiotId | null;
  pair: Pair;
  onPair(pair: Pair): void;
}

function Form({ me, pair, onPair }: Omit<Props, "catalog">) {
  const bridge = useBridge();
  const [a, setA] = useState(pair ? label(pair[0]) : me ? label(me) : "");
  const [b, setB] = useState(pair ? label(pair[1]) : "");
  const [error, setError] = useState("");
  const [friends, setFriends] = useState<RiotId[]>([]);
  // Mon Riot ID arrive après le premier rendu.
  useEffect(() => {
    if (me) setA((current) => current || label(me));
  }, [me?.gameName, me?.tagLine]);
  useEffect(() => {
    let alive = true;
    bridge
      .listFriends()
      .then((list) => alive && setFriends(list.map((f) => f.riotId)))
      .catch((err: unknown) => console.error("list_friends", err));
    return () => {
      alive = false;
    };
  }, [bridge]);
  const suggestions = [...new Set([...(me ? [me] : []), ...friends, ...readRecent()].map(label))];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const x = parseRiotId(a);
    const y = parseRiotId(b);
    if (!x || !y) return setError(t("compare.player.badId"));
    if (sameId(x, y)) return setError(t("compare.player.same"));
    setError("");
    onPair([x, y]);
  };
  const field = (slot: "A" | "B", value: string, set: (v: string) => void) => (
    <label>
      <span>{t("compare.player.field", { slot })}</span>
      <input type="text" list="cmp-players" autoComplete="off" spellCheck={false} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );

  return (
    <form className="cmp-form" onSubmit={submit} noValidate>
      {field("A", a, setA)}
      {field("B", b, setB)}
      <datalist id="cmp-players">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <button type="submit" className="kb main">
        {t("compare.player.go")}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

type Loaded = { id: RiotId; profile: PlayerProfile | null; error: string };

function useProfile(id: RiotId, attempt: number): Loaded {
  const bridge = useBridge();
  const key = `${label(id).toLowerCase()}/${attempt}`;
  const [state, setState] = useState<{ key: string; profile: PlayerProfile | null; error: string }>();
  useEffect(() => {
    let alive = true;
    bridge
      .getProfile(id.gameName, id.tagLine)
      .then((profile) => alive && setState({ key, profile, error: "" }))
      .catch((err: unknown) => {
        console.error("get_profile", err);
        if (alive) setState({ key, profile: null, error: profileErrorText(err) });
      });
    return () => {
      alive = false;
    };
  }, [bridge, key]);
  return state?.key === key ? { id, profile: state.profile, error: state.error } : { id, profile: null, error: "" };
}

const gamesText = (n: number) => t(plural(n) ? "compare.games.many" : "compare.games.one", { n: count(n) });

function rankCell(entry: RankedEntry | null): Cell {
  if (!entry) return { value: null, text: t("compare.unranked") };
  const games = entry.wins + entry.losses;
  return {
    value: null,
    text: `${rankLabel(entry.tier, entry.division)} · ${t("compare.lp", { n: entry.lp })}`,
    note: games > 0 ? t("compare.record", { wins: entry.wins, losses: entry.losses, rate: pct(winRate(entry.wins, games)) }) : undefined,
  };
}

function Result({ a, b, catalog }: { a: PlayerProfile; b: PlayerProfile; catalog: Catalog | null }) {
  const [queue, setQueue] = useState("all");
  const id = queue === "all" ? null : Number(queue);
  const histA = usePlayerHistory(a.puuid, id);
  const histB = usePlayerHistory(b.puuid, id);
  const names: [string, string] = [a.gameName, b.gameName];
  const profiles = [a, b] as const;
  const histories = [histA, histB] as const;
  const games: Game[][] = profiles.map((p, i) => gamesOf(histories[i]!.matches, p.puuid, histories[i]!.scores));
  const wins = profiles.map((p, i) =>
    histories[i]!.matches.filter((m) => !m.remake && m.durationS > 0 && m.participants.some((x) => x.puuid === p.puuid && x.win)).length,
  );
  const row = (rowId: string, text: string, cell: (i: 0 | 1) => Cell, better?: "high" | "low"): CompareRow => ({ id: rowId, label: text, cells: [cell(0), cell(1)], better });
  const metric = (m: MetricId, fmt: (n: number) => string) => (i: 0 | 1) => {
    const v = average(m, games[i]!);
    return v === null ? DASH : { value: v, text: fmt(v) };
  };
  const ranks = [
    row("solo", t("compare.queue.solo"), (i) => rankCell(profiles[i].solo)),
    row("flex", t("compare.queue.flex"), (i) => rankCell(profiles[i].flex)),
    row("level", t("compare.level"), (i) => ({ value: profiles[i].summonerLevel, text: count(profiles[i].summonerLevel) })),
  ];
  const form = [
    row("games", t("champpage.sample"), (i) => {
      const oldest = histories[i].matches.at(-1);
      return { value: null, text: count(games[i]!.length), note: oldest ? t("compare.since", { date: day.format(oldest.gameCreation) }) : undefined };
    }),
    row("wr", t("tierlist.col.winRate"), (i) => (games[i]!.length ? { value: wins[i]! / games[i]!.length, text: pct(wins[i]! / games[i]!.length) } : DASH), "high"),
    row("kda", t("compare.stat.kda"), metric("kda", (n) => two.format(n)), "high"),
    row("kp", t("compare.stat.kp"), metric("kp", pct), "high"),
    row("cs", t("compare.stat.csMin"), metric("csMin", (n) => one.format(n)), "high"),
    row("gold", t("compare.stat.goldMin"), metric("goldMin", (n) => one.format(n)), "high"),
    row("damage", t("compare.stat.damageMin"), metric("dmgMin", (n) => one.format(n)), "high"),
    row("share", t("compare.stat.damageShare"), metric("dmgShare", pct), "high"),
    row("vision", t("compare.stat.visionMin"), metric("visionMin", (n) => two.format(n)), "high"),
  ];
  const champions = [0, 1, 2].map((n) =>
    row(`top${n}`, t("compare.topN", { n: n + 1 }), (i) => {
      const c = profiles[i].topChampions[n];
      if (!c) return DASH;
      return { value: null, text: championName(catalog, c.championId, c.championName), note: `${gamesText(c.games)} · ${pct(winRate(c.wins, c.games))}` };
    }),
  );

  const loading = histA.loading || histB.loading;
  const failed = histA.error || histB.error;
  const shared = together(histA.matches, histB.matches, a.puuid, b.puuid);
  const more = histories.filter((h) => h.hasMore && h.matches.length < LOADED_MAX);

  // Chaque joueur est montré par son champion le plus joué.
  const side = (p: PlayerProfile): VersusSide => {
    const main = p.topChampions[0];
    return { art: main ? centeredOf(catalog, main.championId, main.championName) : null, name: p.gameName, sub: <small>#{p.tagLine}</small> };
  };
  const main = a.topChampions[0];
  useScene(main ? centeredOf(catalog, main.championId, main.championName) : null, "veil");

  return (
    <>
      <Versus sides={[side(a), side(b)]}>
        <span className="vs-word" aria-hidden="true">
          vs
        </span>
      </Versus>
      <div className="cmp-filters">
        <Select
          label={t("compare.queue")}
          value={queue}
          onChange={setQueue}
          options={[
            { value: "all", label: t("compare.queue.all") },
            { value: "420", label: t("compare.queue.solo") },
            { value: "440", label: t("compare.queue.flex") },
            { value: "450", label: "ARAM" },
          ]}
        />
        {loading && (
          <span className="loading-line" role="status">
            {t("compare.loading")}
          </span>
        )}
      </div>
      {failed && (
        <p className="muted" role="alert">
          {failed}{" "}
          <button type="button" className="seg wide" onClick={() => histories.forEach((h) => h.error && h.retry())}>
            {t("common.retry")}
          </button>
        </p>
      )}
      <div className="cmp-grid">
        <CompareTable label={t("compare.form")} names={names} rows={form} />
        <div>
          <CompareTable label={t("compare.ranks")} names={names} rows={ranks} />
          <CompareTable label={t("compare.champions")} names={names} rows={champions} />
        </div>
      </div>
      {(!loading || shared.matches.length > 0) && !failed && <Shared shared={shared} names={names} catalog={catalog} />}
      <p className="muted">
        {t("compare.together.window", { a: count(histA.matches.length), nameA: a.gameName, b: count(histB.matches.length), nameB: b.gameName })}
      </p>
      {more.length > 0 && (
        <button type="button" className="seg wide cmp-more" disabled={loading} onClick={() => more.forEach((h) => h.loadMore())}>
          {t("compare.together.more")}
        </button>
      )}
    </>
  );
}

function Shared({ shared, names, catalog }: { shared: Together; names: [string, string]; catalog: Catalog | null }) {
  const { ally, versus, matches } = shared;
  const player = (p: Together["matches"][number]["a"]) => {
    const name = championName(catalog, p.championId, p.championName);
    return (
      <span className="cmp-player">
        <span aria-hidden="true">
          <GameIcon lazy src={championImage(catalog, p.championId, p.championName)} fallback={initials(name)} />
        </span>
        <span>
          {p.gameName} · {name}
          <small>
            {p.kills}/{p.deaths}/{p.assists}
          </small>
        </span>
      </span>
    );
  };
  return (
    <section className="cmp-card" aria-label={t("compare.together")}>
      <h2>{t("compare.together")}</h2>
      {matches.length === 0 ? (
        <p className="muted">{t("compare.together.none")}</p>
      ) : (
        <>
          <div className="cmp-totals">
            <div role="group" aria-label={t("compare.together.ally")}>
              <h3>{t("compare.together.ally")}</h3>
              <strong>{gamesText(ally.games)}</strong>
              {ally.games > 0 && <span>{t("compare.record", { wins: ally.wins, losses: ally.games - ally.wins, rate: pct(winRate(ally.wins, ally.games)) })}</span>}
            </div>
            <div role="group" aria-label={t("compare.together.versus")}>
              <h3>{t("compare.together.versus")}</h3>
              <strong>{gamesText(versus.games)}</strong>
              {versus.games > 0 && <span>{t("compare.together.score", { a: names[0], x: versus.aWins, y: versus.bWins, b: names[1] })}</span>}
            </div>
          </div>
          <ul className="cmp-matches">
            {matches.slice(0, SHOWN_MAX).map(({ match, a, b, ally: same }) => (
              <li key={match.matchId} className={a.win ? "cmp-won" : "cmp-lost"}>
                <span>
                  <strong>
                    {same
                      ? t(a.win ? "compare.result.allyWin" : "compare.result.allyLoss")
                      : t("compare.result.versus", { name: a.win ? a.gameName : b.gameName })}
                  </strong>
                  <small>
                    {queueName(match.queueId)} · {day.format(match.gameCreation)}
                  </small>
                </span>
                {player(a)}
                {player(b)}
              </li>
            ))}
          </ul>
          {matches.length > SHOWN_MAX && <p className="muted">{t("compare.together.shown", { n: SHOWN_MAX, total: count(matches.length) })}</p>}
        </>
      )}
    </section>
  );
}

function Loading({ pair, catalog }: { pair: [RiotId, RiotId]; catalog: Catalog | null }) {
  const [attempt, setAttempt] = useState(0);
  const a = useProfile(pair[0], attempt);
  const b = useProfile(pair[1], attempt);
  const errors = [a, b].filter((x) => x.error);
  if (errors.length > 0) {
    return (
      <EmptyBox>
        <div role="alert">
          {errors.map((x) => (
            <p key={label(x.id)}>
              {label(x.id)} : {x.error}
            </p>
          ))}
        </div>
        <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  }
  if (!a.profile || !b.profile) {
    return (
      <p className="muted" role="status">
        {t("compare.loading")}
      </p>
    );
  }
  return <Result a={a.profile} b={b.profile} catalog={catalog} />;
}

export default function Players({ catalog, me, pair, onPair }: Props) {
  return (
    <>
      <Form me={me} pair={pair} onPair={onPair} />
      {pair ? (
        <Loading key={pair.map(label).join("/").toLowerCase()} pair={pair} catalog={catalog} />
      ) : (
        <EmptyBox>
          <p role="status">{t("compare.player.empty")}</p>
        </EmptyBox>
      )}
    </>
  );
}
