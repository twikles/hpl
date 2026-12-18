import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AppState } from "../generated/AppState";
import type { LastImport } from "../generated/LastImport";
import type { PartResult } from "../generated/PartResult";
import { ago, nameOr, pct, STATS_ERROR_TEXT } from "../format";
import GameIcon from "./GameIcon";
import Skel from "./Skeleton";

interface Props {
  state: AppState;
  autoImport: boolean | null;
  onAutoImport(v: boolean): void;
  importing: boolean;
  importFailed: boolean;
  onImport(): void;
}

const shareFmt = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 0 });

function RuneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 5 L17 12 L12 19 L7 12 Z" fill="currentColor" />
    </svg>
  );
}

const mark = (r: PartResult) => (r === "ok" ? "✓" : "✗");

function LastImportLine({ last }: { last: LastImport }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const r = last.result;
  const parts: [string, PartResult][] = [
    ["runes", r.runes],
    ["sorts", r.spells],
    ["objets", r.items],
  ];
  return (
    <div className="last" role="status">
      <span>⟳ dernier import {ago(last.atMs, now)}</span>
      <span className="sr-only">{`runes ${mark(r.runes)} · sorts ${mark(r.spells)} · objets ${mark(r.items)}`}</span>
      {/* Rejoué à chaque nouvel import (clé = horodatage). */}
      <span className="parts" aria-hidden="true" key={last.atMs}>
        {parts.map(([name, res], i) => (
          <span key={name} className={`part ${res}`} style={{ "--i": i } as CSSProperties}>
            <span className="part-mark">{mark(res)}</span>
            {name}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Vrai pendant ~1 s après l'arrivée d'un import récent (lueur du bouton). */
function useFreshImport(last: LastImport | null): "ok" | "partial" | null {
  const [fresh, setFresh] = useState<"ok" | "partial" | null>(null);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!last || last.atMs === seen.current) return;
    seen.current = last.atMs;
    if (Date.now() - last.atMs > 5000) return;
    const r = last.result;
    setFresh(r.runes === "ok" && r.spells === "ok" && r.items === "ok" ? "ok" : "partial");
    const t = setTimeout(() => setFresh(null), 1200);
    return () => clearTimeout(t);
  }, [last]);
  return fresh;
}

function TreesSkeleton() {
  return (
    <div className="trees" aria-hidden="true">
      {[4, 2].map((n, t) => (
        <div className="tree" key={t}>
          <Skel w={90} h={10} style={{ marginBottom: 12 }} />
          {Array.from({ length: n }, (_, i) => (
            <div className={t === 0 && i === 0 ? "rune key" : "rune"} key={i}>
              <Skel w={t === 0 && i === 0 ? 30 : 22} h={t === 0 && i === 0 ? 30 : 22} r={999} />
              <Skel w={`${[62, 48, 70, 54][i]}%`} h={12} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function RunesPanel({ state, autoImport, onAutoImport, importing, importFailed, onImport }: Props) {
  const { stats, labels } = state;
  const rune = (id: number) => nameOr(labels?.runeNames, id);
  const runeIcon = (id: number) => labels?.runeIcons?.[id];
  const fresh = useFreshImport(state.lastImport);
  // Shard names come from the core (static_data.rs), like every other name.
  const shard = (id: number) => nameOr(labels?.runeNames, id);

  const skeleton = !stats && !state.statsError && state.loading;
  let blocked: string | null = null;
  if (!stats) {
    blocked = state.statsError
      ? STATS_ERROR_TEXT[state.statsError]
      : state.loading
        ? "Chargement des stats…"
        : "Pas de stats pour ce champion pour l'instant.";
  }

  return (
    <section className="col" aria-label="Runes">
      <div className="swap runes-body" key={`${state.selection?.championId ?? "x"}-${state.role ?? "x"}-${stats ? "s" : skeleton ? "l" : "n"}`}>
      <div className="runes-head">
        <h2>Page de runes recommandée</h2>
        {stats && (
          <span className="runes-meta">
            {pct(stats.runes.winRate)} WR · jouée {shareFmt.format(stats.games ? stats.runes.games / stats.games : 0)} du temps
          </span>
        )}
      </div>

      {stats && (stats.fromPreviousPatch || stats.lowData) && (
        <div className="flags">
          {stats.fromPreviousPatch && (
            <div className="banner" role="note">
              Stats du patch précédent <span className="mono muted">· {stats.patch}</span>
            </div>
          )}
          {stats.lowData && <span className="badge">Peu de données</span>}
        </div>
      )}

      {stats ? (
        <>
          <div className="trees">
            {(
              [
                [stats.runes.value.primaryStyleId, stats.runes.value.perkIds.slice(0, 4)],
                [stats.runes.value.subStyleId, stats.runes.value.perkIds.slice(4)],
              ] as const
            ).map(([style, perks], t) => (
              <div className={t === 0 ? "tree primary" : "tree"} key={style}>
                <div className="label tree-label">
                  <GameIcon src={runeIcon(style)} fallback={null} className="style-icon" />
                  {rune(style)}
                </div>
                {perks.map((id, i) => (
                  <div
                    className={t === 0 && i === 0 ? "rune key" : "rune"}
                    key={id}
                    style={{ "--i": t * 4 + i } as CSSProperties}
                  >
                    <GameIcon src={runeIcon(id)} fallback={<RuneIcon />} />
                    <span>{rune(id)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="shards">
            <span className="label">Fragments</span>
            {stats.runes.value.shardIds.map((id, i) => (
              <span className="chip" key={i}>
                {shard(id)}
              </span>
            ))}
          </div>
        </>
      ) : skeleton ? (
        <>
          <p className="loading-line" id="import-blocked" role="status">
            {blocked}
          </p>
          <TreesSkeleton />
          <div className="shards" aria-hidden="true">
            <Skel w={80} h={10} />
            <Skel w={110} h={28} r={6} />
            <Skel w={110} h={28} r={6} />
            <Skel w={96} h={28} r={6} />
          </div>
        </>
      ) : (
        <div className="notice-row">
          <p className="notice" id="import-blocked" role={state.statsError ? "alert" : "status"}>
            {blocked}
          </p>
          {state.statsError && (
            <button type="button" className="seg" onClick={onImport}>
              Réessayer
            </button>
          )}
        </div>
      )}

      </div>

      <div className="spacer" />
      <div className="actions">
        <button
          type="button"
          className={`import${importing ? " busy" : ""}${fresh ? ` fresh-${fresh}` : ""}`}
          disabled={!stats || importing}
          aria-busy={importing || undefined}
          aria-describedby={blocked ? "import-blocked" : undefined}
          onClick={onImport}
        >
          Importer runes, sorts et objets
          {importing && <span className="import-progress" aria-hidden="true" />}
        </button>
        <label className="check">
          <input
            type="checkbox"
            checked={autoImport ?? false}
            disabled={autoImport === null}
            onChange={(e) => onAutoImport(e.target.checked)}
          />
          Import auto au verrouillage
        </label>
        {/* Ligne d'état à hauteur fixe : pas de saut de mise en page pendant l'import. */}
        {blocked ? (
          <div className="last">
            <span className="reason">import indisponible sans stats</span>
          </div>
        ) : importing ? (
          <div className="last">
            <span className="reason">import en cours…</span>
          </div>
        ) : importFailed ? (
          <div className="last">
            <span className="reason">L'import a échoué.</span>
          </div>
        ) : state.lastImport ? (
          <LastImportLine last={state.lastImport} />
        ) : (
          <div className="last" aria-hidden="true" />
        )}
      </div>
    </section>
  );
}
