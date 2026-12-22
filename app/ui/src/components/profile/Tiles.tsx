import { useEffect, useMemo, useState } from "react";
import { useBridge } from "../../bridge";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { pct } from "../../format";
import { t, type TKey } from "../../i18n";
import FilterBar from "../filters/FilterBar";
import { QUEUE_IDS, useFilters } from "../../filters";
import { useHistory } from "./history-source";
import Sparkline from "./Sparkline";
import { buildTiles, gamesOf, MIN_GAMES, RECENT, WINDOW, type MetricId, type Tile } from "./tiles-format";

const LABEL: Record<MetricId, TKey> = {
  score: "tiles.score",
  kda: "tiles.kda",
  kp: "tiles.kp",
  csMin: "tiles.csMin",
  dmgMin: "tiles.dmgMin",
  dmgShare: "tiles.dmgShare",
  goldMin: "tiles.goldMin",
  visionMin: "tiles.visionMin",
};

const num1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const signed = (f: Intl.NumberFormat, v: number) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + f.format(Math.abs(v));

/** Valeur, écart signé et valeur d'une partie, dans l'unité de la tuile. */
function fmt(id: MetricId): { value(v: number): string; delta(v: number): string } {
  switch (id) {
    case "score":
      return { value: (v) => int.format(v), delta: (v) => signed(int, v) };
    case "kda":
      return { value: (v) => num2.format(v), delta: (v) => signed(num2, v) };
    case "csMin":
      return { value: (v) => num1.format(v), delta: (v) => signed(num1, v) };
    case "visionMin":
      return { value: (v) => num1.format(v), delta: (v) => signed(num1, v) };
    case "goldMin":
    case "dmgMin":
      return { value: (v) => int.format(v), delta: (v) => signed(int, v) };
    default:
      return { value: (v) => pct(v), delta: (v) => `${signed(num1, v * 100)}\u00a0pt` };
  }
}

function TileCard({ tile }: { tile: Tile }) {
  const f = fmt(tile.id);
  const label = t(LABEL[tile.id]);
  const d = tile.delta;
  // Un écart arrondi à zéro n'est ni une hausse ni une baisse.
  const shown = d === null ? null : f.delta(d);
  const flat = shown === null || !/[1-9]/.test(shown);
  return (
    <li className="tile">
      <span className="label">{label}</span>
      <strong className="tile-value mono">{f.value(tile.value)}</strong>
      {shown !== null && (
        <span className={`tile-delta mono ${flat ? "" : d! > 0 ? "up" : "down"}`}>
          {shown} <span className="muted">{t("tiles.vsAverage", { n: RECENT, m: tile.priorCount })}</span>
        </span>
      )}
      <Sparkline values={tile.series} />
      <span className="sr-only">
        {t("tiles.series", { name: label })} {tile.series.map((v) => f.value(v)).join(", ")}
      </span>
    </li>
  );
}

type Load = { key: string; status: "loading" } | { key: string; status: "failed" } | { key: string; status: "ready"; matches: MatchSummary[]; scores: MatchScores[] };

interface Props {
  puuid: string;
}

/** Tableau de bord à tuiles : les 30 dernières parties du joueur (file au choix), calculées depuis l'historique. */
export default function Tiles({ puuid }: Props) {
  const bridge = useBridge();
  const filters = useFilters();
  const queue = QUEUE_IDS[filters.queue];
  const src = useHistory(puuid);
  const [nonce, setNonce] = useState(0);
  const key = `${puuid}:${queue?.join("+") ?? "all"}:${nonce}`;
  const [load, setLoad] = useState<Load>({ key, status: "loading" });
  // Sans filtre, la première page vient de la source partagée (celle des dernières parties).
  const shared = queue === null ? src : null;
  const sharedStatus = shared?.status ?? "ready";
  const sharedPage = shared?.page ?? null;
  useEffect(() => {
    if (sharedStatus === "loading") return void setLoad({ key, status: "loading" });
    if (sharedStatus === "failed") return void setLoad({ key, status: "failed" });
    let alive = true;
    setLoad({ key, status: "loading" });
    (async () => {
      // Une file « Normale » regroupe plusieurs identifiants : une requête chacun, fusionnées par date.
      const pages = async (start: number | null) =>
        Promise.all((queue ?? [null]).map((q) => bridge.getHistory(puuid, start ?? 0, q)));
      const firsts = sharedPage ? [sharedPage] : await pages(0);
      let matches = firsts.flatMap((p) => p.matches);
      let scores = firsts.flatMap((p) => p.scores ?? []);
      // 20 parties par page : la seconde ne part que s'il en manque pour atteindre la fenêtre.
      if (firsts.some((p) => p.hasMore) && gamesOf(matches, puuid).length < WINDOW) {
        const more = await Promise.all(
          (queue ?? [null]).map((q, i) => (firsts[i]?.hasMore ? bridge.getHistory(puuid, firsts[i]!.matches.length, q) : null)),
        );
        matches = matches.concat(more.flatMap((p) => p?.matches ?? []));
        scores = scores.concat(more.flatMap((p) => p?.scores ?? []));
      }
      return { matches: matches.sort((a, b) => b.gameCreation - a.gameCreation), scores };
    })()
      .then(({ matches, scores }) => alive && setLoad({ key, status: "ready", matches, scores }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        if (alive) setLoad({ key, status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, queue, key, sharedStatus, sharedPage]);
  const current = load.key === key ? load : null;
  const champions = useMemo(
    () =>
      current?.status === "ready"
        ? [...new Set(current.matches.flatMap((m) => m.participants.filter((p) => p.puuid === puuid).map((p) => p.championName)))].sort()
        : [],
    [current, puuid],
  );
  const { champion, result } = filters;
  const tiles = useMemo(() => {
    if (current?.status !== "ready") return [];
    // Champion et résultat filtrent les parties chargées (comme dans l'Historique).
    const picked = current.matches.filter((m) => {
      const me = m.participants.find((p) => p.puuid === puuid);
      if (!me) return false;
      if (champion && me.championName !== champion) return false;
      return result === "all" || (!m.remake && me.win === (result === "win"));
    });
    return buildTiles(gamesOf(picked, puuid, current.scores));
  }, [current, puuid, champion, result]);
  const untouched = filters.queue === "all" && champion === "" && result === "all";
  // Sans filtre et sans assez de parties, la section n'a rien à dire : elle disparaît.
  if (untouched && current?.status === "ready" && tiles.length === 0) return null;
  return (
    <section className="card tiles" aria-label={t("tiles.title")}>
      <div className="card-head">
        <span className="label">{t("tiles.titleWindow", { n: WINDOW })}</span>
      </div>
      <FilterBar champions={champions} />
      {!current || current.status === "loading" ? (
        <p role="status" className="muted">
          {t("tiles.loading")}
        </p>
      ) : current.status === "failed" ? (
        <div className="home-empty">
          <p role="alert">{t("tiles.error")}</p>
          <button type="button" className="seg" onClick={() => {
              if (queue === null) src.reload();
              setNonce((n) => n + 1);
            }}>
            {t("common.retry")}
          </button>
        </div>
      ) : tiles.length === 0 ? (
        <p role="status" className="muted">
          {t("tiles.notEnough", { n: MIN_GAMES })}
        </p>
      ) : (
        <ul className="tiles-grid">
          {tiles.map((tile) => (
            <TileCard key={tile.id} tile={tile} />
          ))}
        </ul>
      )}
    </section>
  );
}
