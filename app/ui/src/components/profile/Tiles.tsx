import { tip } from "../../ui/Tips";
import { pct } from "../../format";
import { t, type TKey, numberFormat } from "../../i18n";
import Sparkline from "./Sparkline";
import { RECENT, type MetricId, type Tile } from "./tiles-format";

/** Ordre d'affichage : deux rangées de quatre. */
const ORDER: readonly MetricId[] = ["kda", "score", "kp", "csMin", "dmgMin", "dmgShare", "goldMin", "visionMin"];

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

/** Libellé court visible ; le libellé complet reste lu par les lecteurs d'écran. */
const SHORT: Record<MetricId, TKey> = {
  score: "tiles.short.score",
  kda: "tiles.kda",
  kp: "tiles.short.kp",
  csMin: "tiles.short.csMin",
  dmgMin: "tiles.short.dmgMin",
  dmgShare: "tiles.short.dmgShare",
  goldMin: "tiles.short.goldMin",
  visionMin: "tiles.short.visionMin",
};

const num1 = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num2 = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = numberFormat({ maximumFractionDigits: 0 });
const signed = (f: Intl.NumberFormat, v: number) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + f.format(Math.abs(v));

/** Valeur et écart signé, dans l'unité de la tuile. */
function fmt(id: MetricId): { value(v: number): string; delta(v: number): string } {
  switch (id) {
    case "kda":
      return { value: (v) => num2.format(v), delta: (v) => signed(num2, v) };
    case "csMin":
    case "visionMin":
      return { value: (v) => num1.format(v), delta: (v) => signed(num1, v) };
    case "score":
    case "goldMin":
    case "dmgMin":
      return { value: (v) => int.format(v), delta: (v) => signed(int, v) };
    default:
      return { value: (v) => pct(v), delta: (v) => `${signed(num1, v * 100)}\u00a0pt` };
  }
}

function TileCard({ id, tile }: { id: MetricId; tile: Tile | undefined }) {
  const f = fmt(id);
  const label = t(LABEL[id]);
  const d = tile?.delta ?? null;
  // Un écart arrondi à zéro n'est ni une hausse ni une baisse.
  const written = d === null ? null : f.delta(d);
  const flat = written === null || !/[1-9]/.test(written);
  // Et ne porte aucun signe : « −0,0 » annoncerait une baisse.
  const shown = written !== null && flat ? f.delta(0) : written;
  return (
    <li className="dtile">
      <span className="dtile-text">
        <span className="dtile-label" {...tip(label)}>
          {t(SHORT[id])}
        </span>
        <strong className="dtile-value">{tile ? f.value(tile.value) : "—"}</strong>
        {shown !== null && (
          <span className={!flat && d! < 0 ? "dtile-delta down" : "dtile-delta"} {...tip(t("tiles.vsAverage", { n: RECENT, m: tile!.priorCount }))}>
            {!flat && (
              <span className={d! > 0 ? "arrow up" : "arrow down"} aria-hidden="true">
                {d! > 0 ? "↑" : "↓"}
              </span>
            )}
            {shown}
            <span className="sr-only"> {t("tiles.vsAverage", { n: RECENT, m: tile!.priorCount })}</span>
          </span>
        )}
      </span>
      {tile && <Sparkline values={tile.series} />}
      {tile && (
        <span className="sr-only">
          {t("tiles.series", { name: label })} {tile.series.map((v) => f.value(v)).join(", ")}
        </span>
      )}
    </li>
  );
}

/** Les huit tuiles ; une mesure sans donnée (ancien serveur) reste à sa place avec un tiret. */
export default function TileGrid({ tiles }: { tiles: readonly Tile[] }) {
  return (
    <ul className="dtiles" aria-label={t("tiles.title")}>
      {ORDER.map((id) => (
        <TileCard key={id} id={id} tile={tiles.find((x) => x.id === id)} />
      ))}
    </ul>
  );
}
