import { tip } from "../../ui/Tips";
import { useEffect, useMemo, useState } from "react";
import { useBridge } from "../../bridge";
import { QUEUE_IDS, QUEUE_KEYS, type QueueKey } from "../../filters";
import { bracketTag, count, pct, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { RankAverages } from "../../generated/RankAverages";
import type { RankedEntry } from "../../generated/RankedEntry";
import type { Role } from "../../generated/Role";
import { t, type TKey, dateFormat, numberFormat } from "../../i18n";
import { championName, profileErrorText } from "../../profile-format";
import { QUEUE_LABEL } from "../home/dash/Dashboard";
import Select from "../Select";
import RoleIcon from "../tierlist/RoleIcon";
import { lensGames, measure, metric, MIN_SIDE, PERIODS, rankRange, windows, type LensGame, type MetricId, type Unit } from "./metrics";
import Radar, { AXES, type AxisValues } from "./Radar";

const SOLO = 420;
const ROLES: readonly (Role | null)[] = [null, "top", "jungle", "mid", "adc", "support"];
const SECTIONS: readonly { id: string; title: TKey; metrics: readonly MetricId[] }[] = [
  { id: "combat", title: "lens.combat", metrics: ["kills", "deaths", "assists", "kda", "kp", "dmgMin", "dmgShare"] },
  { id: "farm", title: "lens.lane", metrics: ["csMin", "goldMin"] },
  { id: "objectives", title: "lens.objectives", metrics: ["objMin", "turretMin", "turrets", "dragons", "barons"] },
  { id: "vision", title: "lens.vision", metrics: ["visionMin", "placed", "control", "destroyed"] },
  { id: "survival", title: "lens.survival", metrics: ["deaths", "timeDead", "takenMin", "mitigatedMin"] },
];

const format = (digits: number) => numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits });
const one = format(1);
const two = format(2);
const dateFmt = dateFormat({ day: "numeric", month: "short" });

function show(unit: Unit, value: number): string {
  if (unit === "pct") return pct(value);
  if (unit === "dec2") return two.format(value);
  if (unit === "num") return one.format(value);
  return count(Math.round(value));
}

/** Écart écrit avec son sens : « −4,0 · mieux ». */
function Gap({ id, value, from }: { id: MetricId; value: number; from: number }) {
  const { unit, lower } = metric(id);
  const gap = value - from;
  const size = unit === "pct" ? t("lens.points", { n: one.format(Math.abs(gap) * 100) }) : show(unit, Math.abs(gap));
  // Un écart qui s'écrit zéro n'est ni mieux ni moins bien.
  const none = show(unit, Math.abs(gap)) === show(unit, 0);
  if (none) return <span className="lens-gap">{t("lens.same")}</span>;
  const signed = `${gap > 0 ? "+" : "\u2212"}${size}`;
  if (lower === null) return <span className="lens-gap">{signed}</span>;
  const good = lower ? gap < 0 : gap > 0;
  return <span className={good ? "lens-gap good" : "lens-gap bad"}>{t(good ? "lens.better" : "lens.worse", { gap: signed })}</span>;
}

type Averages = { key: string; data: RankAverages | null; err?: unknown };

interface Props {
  puuid: string;
  own: boolean;
  solo: RankedEntry | null;
  matches: readonly MatchSummary[];
  scores: readonly MatchScores[];
  loading: boolean;
  error: string;
  onRetry(): void;
  catalog: Catalog | null;
  queue: QueueKey;
  onQueue(queue: QueueKey): void;
  role: Role | null;
  onRole(role: Role | null): void;
}

/** Ses parties comparées à ses parties d'avant, ou aux moyennes de sa tranche. */
export default function Lens({ puuid, own, solo, matches, scores, loading, error, onRetry, catalog, queue, onQueue, role, onRole }: Props) {
  const bridge = useBridge();
  const [wanted, setMode] = useState<"evolution" | "rank">("evolution");
  const [period, setPeriod] = useState<number>(10);
  const [picked, setPicked] = useState("");
  const [averages, setAverages] = useState<Averages | null>(null);
  const [attempt, setAttempt] = useState(0);

  const ids = QUEUE_IDS[queue];
  // Solo contre solo : la comparaison au rang n'a pas de sens sur une autre file.
  const rankAllowed = ids === null || ids.includes(SOLO);
  const mode = rankAllowed ? wanted : "evolution";
  const all = useMemo(() => lensGames(matches, scores, puuid), [matches, scores, puuid]);
  const filtered = all.filter((g) => (ids === null || ids.includes(g.queueId)) && (role === null || g.role === role));

  const combos = useMemo(() => {
    const by = new Map<string, { championId: number; role: Role; name: string; games: number }>();
    for (const g of filtered) {
      if (g.queueId !== SOLO || !g.role) continue;
      const key = `${g.championId}:${g.role}`;
      const c = by.get(key) ?? { championId: g.championId, role: g.role, name: g.championName, games: 0 };
      c.games += 1;
      by.set(key, c);
    }
    return [...by].sort((a, b) => b[1].games - a[1].games);
  }, [filtered]);
  const combo = mode === "rank" ? (combos.find(([key]) => key === picked) ?? combos[0])?.[1] : undefined;
  const comboGames = combo ? filtered.filter((g) => g.queueId === SOLO && g.championId === combo.championId && g.role === combo.role) : [];

  const range = solo ? rankRange(solo.tier) : null;
  const asked = combo && range ? `${combo.championId}:${combo.role}:${range.min}:${range.max}` : "";
  useEffect(() => {
    if (!combo || !range) return;
    let alive = true;
    setAverages(null);
    bridge
      .getChampionAverages(combo.championId, combo.role, range.min, range.max)
      .then((data) => alive && setAverages({ key: asked, data }))
      .catch((err: unknown) => {
        console.error("get_champion_averages", err);
        if (alive) setAverages({ key: asked, data: null, err });
      });
    return () => {
      alive = false;
    };
    // `asked` résume le champion, la voie et la tranche.
  }, [bridge, asked, attempt]);
  const answer = averages && averages.key === asked && asked ? averages : null;
  const reference = answer?.data && !answer.data.lowData ? answer.data : null;

  const { current, previous } = windows(mode === "rank" ? comboGames : filtered, period);
  const wins = current.filter((g) => g.win).length;
  const enough = (n: number) => n >= MIN_SIDE;

  const rows = (list: readonly MetricId[]) => (
    <dl>
      {list.map((id) => {
        const now = measure(id, current);
        const before = measure(id, previous);
        const { unit, rank } = metric(id);
        const average = mode === "rank" && rank && reference ? reference[rank] : null;
        const base = mode === "rank" ? average : before.value;
        const compared = base !== null && enough(now.games) && (mode === "rank" || enough(before.games));
        return (
          <div key={id}>
            <dt>{t(`lens.metric.${id}` as TKey)}</dt>
            <dd>
              <strong>{now.value === null ? "\u2014" : show(unit, now.value)}</strong>
              {compared && now.value !== null && <Gap id={id} value={now.value} from={base} />}
              <small>
                {t("lens.over", { n: now.games })}
                {average !== null && ` · ${t("lens.average", { value: show(unit, average) })}`}
                {mode === "evolution" && before.games > 0 && before.value !== null && ` · ${t("lens.before", { value: show(unit, before.value), n: before.games })}`}
              </small>
            </dd>
          </div>
        );
      })}
    </dl>
  );

  const axisOf = (games: readonly LensGame[]) => {
    const values = {} as AxisValues;
    const counts = {} as Record<keyof AxisValues, number>;
    for (const { key } of AXES) {
      const list = games.map((g) => g.axes?.[key]).filter((v): v is number => typeof v === "number");
      values[key] = list.length ? list.reduce((s, v) => s + v, 0) / list.length : null;
      counts[key] = list.length;
    }
    return { values, counts };
  };
  const axesNow = axisOf(current);
  const axesBefore = mode === "evolution" && enough(previous.length) ? axisOf(previous) : null;

  const first = loading && matches.length === 0;

  return (
    <div className="lens">
      <section className="dbox lens-head" aria-label={t("lens.filters")}>
        <div className="dpills" role="group" aria-label={t("lens.compare")}>
          <button type="button" aria-pressed={mode === "evolution"} onClick={() => setMode("evolution")}>
            {t(own ? "lens.mine" : "lens.theirs")}
          </button>
          <button type="button" aria-pressed={mode === "rank"} disabled={!rankAllowed} onClick={() => setMode("rank")}>
            {t(own ? "lens.myRank" : "lens.theirRank")}
          </button>
        </div>
        <div className="dpills" role="group" aria-label={t("lens.period")}>
          {PERIODS.map((n) => (
            <button key={n} type="button" aria-pressed={period === n} onClick={() => setPeriod(n)}>
              {t("lens.lastN", { n })}
            </button>
          ))}
        </div>
        <div className="dpills" role="group" aria-label={t("history.filter.queue")}>
          {QUEUE_KEYS.map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} onClick={() => onQueue(q)}>
              {t(QUEUE_LABEL[q])}
            </button>
          ))}
        </div>
        <div className="dpills" role="group" aria-label={t("dash.role")}>
          {ROLES.map((r) => {
            const label = r ? ROLE_LABEL[r] : t("dash.role.all");
            return (
              <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} {...tip(label)} onClick={() => onRole(r)}>
                <RoleIcon role={r} />
              </button>
            );
          })}
        </div>
        {combo && range && (
          <Select
            label={t("lens.combo")}
            value={`${combo.championId}:${combo.role}`}
            onChange={setPicked}
            options={combos.map(([value, c]) => ({ value, label: t("lens.comboOption", { name: championName(catalog, c.championId, c.name), role: ROLE_LABEL[c.role], n: c.games }) }))}
          />
        )}
        {!rankAllowed && <p className="lens-note">{t("lens.soloOnly")}</p>}
      </section>

      {error && (
        <div className="lens-note" role="alert">
          {error}{" "}
          <button type="button" className="seg" onClick={onRetry}>
            {t("common.retry")}
          </button>
        </div>
      )}

      {first ? (
        <p className="lens-note" role="status">
          {t("history.loading")}
        </p>
      ) : mode === "rank" && !range ? (
        <p className="lens-note" role="status">
          {t("lens.unranked")}
        </p>
      ) : current.length === 0 ? (
        !error && (
          <p className="lens-note" role="status">
            {t(mode === "rank" ? "lens.noSolo" : "lens.empty")}
          </p>
        )
      ) : (
        <>
          <p className="lens-summary" role="status" data-testid="lens-summary">
            {t("lens.summary", { n: current.length, from: dateFmt.format(current.at(-1)!.at), to: dateFmt.format(current[0]!.at), w: wins, l: current.length - wins })}{" "}
            {mode === "evolution" &&
              (enough(current.length) && enough(previous.length) ? t("lens.compared", { n: previous.length }) : t("lens.tooFew", { min: MIN_SIDE, now: current.length, before: previous.length }))}
          </p>
          {mode === "rank" && (
            <p className="lens-note" role="status">
              {!answer ? (
                t("common.loading")
              ) : reference ? (
                <>
                  {t("lens.reference", { bracket: bracketTag(reference.bracket, reference.bracketMax), patch: reference.patch, games: count(reference.games), n: current.length })}
                  {reference.fromPreviousPatch && ` ${t("souls.previousPatch")}`}
                  {!enough(current.length) && ` ${t("lens.tooFewMine", { min: MIN_SIDE })}`}
                </>
              ) : answer.data ? (
                t("lens.lowData", { n: count(answer.data.games) })
              ) : answer.err === "not_found" ? (
                t("lens.noAverages")
              ) : (
                <>
                  {profileErrorText(answer.err)}{" "}
                  <button type="button" className="seg" onClick={() => setAttempt((n) => n + 1)}>
                    {t("common.retry")}
                  </button>
                </>
              )}
            </p>
          )}
          <section className="dbox lens-card lens-overview" aria-label={t("lens.overview")}>
            <h2>{t("lens.overview")}</h2>
            <div>
              <Radar now={axesNow.values} before={axesBefore?.values ?? null} />
              <dl className="lens-axes">
                {AXES.map((a) => {
                  const now = axesNow.values[a.key];
                  const before = axesBefore?.values[a.key] ?? null;
                  return (
                    <div key={a.key}>
                      <dt>{t(a.label)}</dt>
                      <dd>
                        <strong>{now === null ? "\u2014" : Math.round(now)}</strong>
                        <small>
                          {t("lens.over", { n: axesNow.counts[a.key] })}
                          {before !== null && ` · ${t("lens.before", { value: Math.round(before), n: axesBefore!.counts[a.key] })}`}
                        </small>
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {rows(["winRate", "score", "kda", "kp"])}
            </div>
            <p className="lens-hint">{t("lens.axesWhy")}</p>
          </section>
          <div className="lens-grid">
            {SECTIONS.map((s) => (
              <section key={s.id} className="dbox lens-card" aria-label={t(s.title)}>
                <h2>{t(s.title)}</h2>
                {rows(s.metrics)}
              </section>
            ))}
          </div>
          {mode === "evolution" && loading && <p className="lens-note">{t("history.loading")}</p>}
          {mode === "evolution" && previous.length < period && <p className="lens-hint">{t("lens.more")}</p>}
        </>
      )}
    </div>
  );
}
