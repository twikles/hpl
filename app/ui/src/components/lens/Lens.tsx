import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { compare, FILL_MAX, FILL_PAGE, lensGames, measure, metric, MIN_SIDE, PERIODS, rankRange, windows, type Comparison, type LensGame, type MetricId, type Unit, headline } from "./metrics";
import Radar, { AXES, type AxisValues } from "./Radar";

const SOLO = 420;
const ROLES: readonly (Role | null)[] = [null, "top", "jungle", "mid", "adc", "support"];
const SECTIONS: readonly { id: string; title: TKey; metrics: readonly MetricId[] }[] = [
  { id: "combat", title: "lens.combat", metrics: ["kills", "assists", "dmgMin", "dmgShare"] },
  { id: "farm", title: "lens.lane", metrics: ["csMin", "goldMin"] },
  { id: "objectives", title: "lens.objectives", metrics: ["objMin", "turretMin", "turrets", "dragons", "barons"] },
  { id: "vision", title: "lens.vision", metrics: ["visionMin", "placed", "control", "destroyed"] },
  { id: "survival", title: "lens.survival", metrics: ["deaths", "timeDead", "takenMin", "mitigatedMin"] },
];
const OVERVIEW: readonly MetricId[] = ["winRate", "score", "kda", "kp"];
const ALL_METRICS: readonly MetricId[] = [...OVERVIEW, ...SECTIONS.flatMap((s) => s.metrics)];
// L'ARAM n'a pas de poste : Lens ne le propose pas.
const QUEUES = QUEUE_KEYS.filter((q) => q !== "aram");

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

/** Un écart qui s'écrit zéro n'est ni mieux ni moins bien. */
const isNone = (id: MetricId, gap: number) => show(metric(id).unit, Math.abs(gap)) === show(metric(id).unit, 0);

/** Écart écrit avec son sens : « −4,0 · mieux ». */
function Gap({ id, gap, clear }: { id: MetricId; gap: number; clear: boolean }) {
  const { unit, lower } = metric(id);
  const size = unit === "pct" ? t("lens.points", { n: one.format(Math.abs(gap) * 100) }) : show(unit, Math.abs(gap));
  if (isNone(id, gap)) return <span className="lens-gap">{t("lens.same")}</span>;
  const signed = `${gap > 0 ? "+" : "\u2212"}${size}`;
  if (lower === null) return <span className="lens-gap">{signed}</span>;
  if (!clear) return <span className="sr-only">{t("lens.usual")}</span>;
  const good = lower ? gap < 0 : gap > 0;
  return <span className={good ? "lens-gap good" : "lens-gap bad"}>{t(good ? "lens.better" : "lens.worse", { gap: signed })}</span>;
}

/** Le plus net progrès et le plus net recul parmi les écarts qui sortent de la variation. */
function extremes(list: readonly { id: MetricId; c: Comparison }[]) {
  const relative = ({ gap, base }: Comparison) => (base === 0 ? Infinity : Math.abs(gap / base));
  const clear = list
    .filter(({ id, c }) => headline(c) && metric(id).lower !== null && !isNone(id, c.gap))
    .sort((a, b) => (b.c.strength === a.c.strength ? relative(b.c) - relative(a.c) : b.c.strength - a.c.strength));
  const good = ({ id, c }: { id: MetricId; c: Comparison }) => (metric(id).lower ? c.gap < 0 : c.gap > 0);
  return { best: clear.find(good), worst: clear.find((x) => !good(x)) };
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
  hasMore: boolean;
  /** Demande la page suivante, de `count` parties. */
  onMore(count: number): void;
  catalog: Catalog | null;
  queue: QueueKey;
  onQueue(queue: QueueKey): void;
  role: Role | null;
  onRole(role: Role | null): void;
}

/** Ses parties comparées à ses parties d'avant, ou aux moyennes de sa tranche. */
/** Sous un chiffre : la seule valeur de comparaison ; les effectifs sont en info-bulle. */
function Basis({ n, average = null, before }: { n: number; average?: string | null; before: { value: string; n: number } | null }) {
  const compared = [average !== null && t("lens.average", { value: average }), before && t("lens.beforeShort", { value: before.value })].filter(Boolean);
  const full = [t("lens.over", { n }), average !== null && t("lens.average", { value: average }), before && t("lens.before", { value: before.value, n: before.n })].filter(Boolean).join(" · ");
  return (
    <small {...tip(full)}>
      <span className="sr-only">{full}</span>
      <span aria-hidden="true">{compared.length > 0 ? compared.join(" · ") : t("lens.over", { n })}</span>
    </small>
  );
}

export default function Lens({ puuid, own, solo, matches, scores, loading, error, onRetry, hasMore, onMore, catalog, queue: wantedQueue, onQueue, role, onRole }: Props) {
  const bridge = useBridge();
  const [wanted, setMode] = useState<"evolution" | "rank">("evolution");
  const [period, setPeriod] = useState<number>(10);
  const [picked, setPicked] = useState("");
  const [averages, setAverages] = useState<Averages | null>(null);
  const [attempt, setAttempt] = useState(0);

  const queue = wantedQueue === "aram" ? "all" : wantedQueue;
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
  // D'office, le plus joué seulement s'il a de quoi comparer ; sinon c'est au joueur de choisir.
  const usual = combos[0] && combos[0][1].games >= MIN_SIDE ? combos[0] : undefined;
  const combo = mode === "rank" ? (combos.find(([key]) => key === picked) ?? usual)?.[1] : undefined;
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
  // Les deux fenêtres à remplir ; face au rang, une seule.
  const need = mode === "rank" ? range !== null && comboGames.length < period : filtered.length < 2 * period;
  const loaded = matches.length;
  // Chaque départ n'est demandé qu'une fois : une page qui n'apporte rien ne boucle pas.
  const askedFrom = useRef(-1);
  useEffect(() => {
    if (!need || loading || error || !hasMore || loaded >= FILL_MAX || loaded <= askedFrom.current) return;
    askedFrom.current = loaded;
    onMore(Math.min(FILL_PAGE, FILL_MAX - loaded));
  }, [need, loading, error, hasMore, loaded, onMore]);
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
        const c = compared ? compare(id, current, mode === "rank" ? base : previous) : null;
        return (
          <div key={id}>
            <dt>{t(`lens.metric.${id}` as TKey)}</dt>
            <dd>
              <strong>{now.value === null ? "\u2014" : show(unit, now.value)}</strong>
              {c && <Gap id={id} gap={c.gap} clear={c.clear} />}
              <Basis
                n={now.games}
                average={average === null ? null : show(unit, average)}
                before={mode === "evolution" && before.games > 0 && before.value !== null ? { value: show(unit, before.value), n: before.games } : null}
              />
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
  const noPick = mode === "rank" && combos.length > 0 && !combo;

  const compared = ALL_METRICS.flatMap((id) => {
    const { rank } = metric(id);
    const base = mode === "evolution" ? previous : rank && reference ? reference[rank] : null;
    if (base === null || !enough(measure(id, current).games) || (typeof base !== "number" && !enough(measure(id, base).games))) return [];
    const c = compare(id, current, base);
    return c ? [{ id, c }] : [];
  });
  const { best, worst } = extremes(compared);
  const named = ({ id, c }: { id: MetricId; c: Comparison }) =>
    t("lens.item", { label: t(`lens.metric.${id}` as TKey), now: show(metric(id).unit, c.now), base: show(metric(id).unit, c.base) });
  const verdict = [
    best && t(mode === "rank" ? "lens.strongest" : "lens.best", { metric: named(best) }),
    worst && t(mode === "rank" ? "lens.weakest" : "lens.worst", { metric: named(worst) }),
  ]
    .filter(Boolean)
    .join(" ");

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
          {QUEUES.map((q) => (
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
        {mode === "rank" && combos.length > 0 && range && (
          <Select
            label={t("lens.combo")}
            value={combo ? `${combo.championId}:${combo.role}` : ""}
            onChange={setPicked}
            options={[
              ...(combo ? [] : [{ value: "", label: t("lens.pick"), disabled: true }]),
              ...combos.map(([value, c]) => ({ value, label: t("lens.comboOption", { name: championName(catalog, c.championId, c.name), role: ROLE_LABEL[c.role], n: c.games }) })),
            ]}
          />
        )}
        {queue === "all" && <p className="sr-only">{t("lens.riftOnly")}</p>}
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
      ) : noPick ? (
        <p className="lens-note" role="status">
          {t("lens.noFive", { min: MIN_SIDE })}
        </p>
      ) : current.length === 0 ? (
        !error && (
          <p className="lens-note" role="status">
            {t(mode === "rank" ? "lens.noSolo" : "lens.empty")}
          </p>
        )
      ) : (
        <>
          <p className="sr-only" role="status" data-testid="lens-summary">
            {t("lens.summary", { n: current.length, from: dateFmt.format(current.at(-1)!.at), to: dateFmt.format(current[0]!.at), w: wins, l: current.length - wins })}{" "}
            {mode === "evolution" &&
              (enough(current.length) && enough(previous.length) ? t("lens.compared", { n: previous.length }) : t("lens.tooFew", { min: MIN_SIDE, now: current.length, before: previous.length }))}
          </p>
          {compared.length > 0 && (
            <p className="lens-summary" role="status" data-testid="lens-verdict">
              {verdict || t("lens.nothing", { n: current.length })}
            </p>
          )}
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
            <h2 aria-label={t("lens.overview")}>
              {t("lens.overview")} <Info text={t("lens.axesWhy")} />
            </h2>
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
                        <Basis n={axesNow.counts[a.key]} before={before === null ? null : { value: String(Math.round(before)), n: axesBefore!.counts[a.key] }} />
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {rows(["winRate", "score", "kda", "kp"])}
            </div>
          </section>
          <div className="lens-grid">
            {SECTIONS.map((s) => (
              <section key={s.id} className="dbox lens-card" aria-label={t(s.title)}>
                <h2>{t(s.title)}</h2>
                {rows(s.metrics)}
              </section>
            ))}
          </div>
        </>
      )}
      {/* Le bouton reste en place pendant le chargement : le focus clavier n'est pas perdu. */}
      {!first && !error && need && hasMore ? (
        <button type="button" className="seg lens-load" aria-disabled={loading} onClick={() => onMore(FILL_PAGE)}>
          {t(loading ? "history.loading" : "lens.loadMore")}
        </button>
      ) : (
        !first &&
        loading && (
          <p className="lens-note" role="status">
            {t("history.loading")}
          </p>
        )
      )}
    </div>
  );
}
