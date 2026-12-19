import { useEffect, useMemo, useState } from "react";
import { useBridge } from "../../bridge";
import type { MatchSummary } from "../../generated/MatchSummary";
import { pct } from "../../format";
import { t, type TKey } from "../../i18n";
import Sparkline from "./Sparkline";
import { buildTiles, gamesOf, MIN_GAMES, RECENT, WINDOW, type MetricId, type Tile } from "./tiles-format";

const QUEUES: readonly { id: number | null; label: TKey }[] = [
  { id: null, label: "tiles.queue.all" },
  { id: 420, label: "tiles.queue.solo" },
  { id: 440, label: "tiles.queue.flex" },
  { id: 450, label: "tiles.queue.aram" },
  { id: 400, label: "tiles.queue.normal" },
];

const LABEL: Record<MetricId, TKey> = {
  kda: "tiles.kda",
  kp: "tiles.kp",
  csMin: "tiles.csMin",
  dmgMin: "tiles.dmgMin",
  dmgShare: "tiles.dmgShare",
};

const num1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const signed = (f: Intl.NumberFormat, v: number) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + f.format(Math.abs(v));

/** Valeur, écart signé et valeur d'une partie, dans l'unité de la tuile. */
function fmt(id: MetricId): { value(v: number): string; delta(v: number): string } {
  switch (id) {
    case "kda":
      return { value: (v) => num2.format(v), delta: (v) => signed(num2, v) };
    case "csMin":
      return { value: (v) => num1.format(v), delta: (v) => signed(num1, v) };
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
          {shown} <span className="muted">{t("tiles.vsAverage", { n: RECENT })}</span>
        </span>
      )}
      <Sparkline values={tile.series} />
      <span className="sr-only">
        {t("tiles.series", { name: label })} {tile.series.map((v) => f.value(v)).join(", ")}
      </span>
    </li>
  );
}

type Load = { key: string; status: "loading" } | { key: string; status: "failed" } | { key: string; status: "ready"; matches: MatchSummary[] };

interface Props {
  puuid: string;
}

/** Tableau de bord à tuiles : les 30 dernières parties du joueur (file au choix), calculées depuis l'historique. */
export default function Tiles({ puuid }: Props) {
  const bridge = useBridge();
  const [queue, setQueue] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const key = `${puuid}:${queue}:${nonce}`;
  const [load, setLoad] = useState<Load>({ key, status: "loading" });
  useEffect(() => {
    let alive = true;
    setLoad({ key, status: "loading" });
    (async () => {
      // 20 parties par page : la seconde ne part que s'il en manque pour atteindre la fenêtre.
      const first = await bridge.getHistory(puuid, 0, queue);
      let matches = first.matches;
      if (first.hasMore && gamesOf(matches, puuid).length < WINDOW) {
        matches = matches.concat((await bridge.getHistory(puuid, first.matches.length, queue)).matches);
      }
      return matches;
    })()
      .then((matches) => alive && setLoad({ key, status: "ready", matches }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        if (alive) setLoad({ key, status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, queue, key]);
  const current = load.key === key ? load : null;
  const tiles = useMemo(
    () => (current?.status === "ready" ? buildTiles(gamesOf(current.matches, puuid)) : []),
    [current, puuid],
  );
  // Sans filtre et sans assez de parties, la section n'a rien à dire : elle disparaît.
  if (queue === null && current?.status === "ready" && tiles.length === 0) return null;
  return (
    <section className="card tiles" aria-label={t("tiles.title")}>
      <div className="card-head">
        <span className="label">{t("tiles.titleWindow", { n: WINDOW })}</span>
        <div className="tiles-queues" role="group" aria-label={t("tiles.queues")}>
          {QUEUES.map((q) => (
            <button key={q.label} type="button" className="seg" aria-pressed={queue === q.id} onClick={() => setQueue(q.id)}>
              {t(q.label)}
            </button>
          ))}
        </div>
      </div>
      {!current || current.status === "loading" ? (
        <p role="status" className="muted">
          {t("tiles.loading")}
        </p>
      ) : current.status === "failed" ? (
        <div className="home-empty">
          <p role="alert">{t("tiles.error")}</p>
          <button type="button" className="seg" onClick={() => setNonce((n) => n + 1)}>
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
