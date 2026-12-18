import { useEffect, useState } from "react";
import type { AppState } from "../generated/AppState";
import type { LastImport } from "../generated/LastImport";
import type { PartResult } from "../generated/PartResult";
import { ago, nameOr, pct, STATS_ERROR_TEXT } from "../format";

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
  return (
    <div className="last" role="status">
      <span>⟳ dernier import {ago(last.atMs, now)}</span>
      <span>{`runes ${mark(r.runes)} · sorts ${mark(r.spells)} · objets ${mark(r.items)}`}</span>
    </div>
  );
}

export default function RunesPanel({ state, autoImport, onAutoImport, importing, importFailed, onImport }: Props) {
  const { stats, labels } = state;
  const rune = (id: number) => nameOr(labels?.runeNames, id);
  // Shard names come from the core (static_data.rs), like every other name.
  const shard = (id: number) => nameOr(labels?.runeNames, id);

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
              <div className="tree" key={style}>
                <div className="label">{rune(style)}</div>
                {perks.map((id, i) => (
                  <div className={t === 0 && i === 0 ? "rune key" : "rune"} key={id}>
                    <RuneIcon />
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

      <div className="spacer" />
      <div className="actions">
        <button
          type="button"
          className="import"
          disabled={!stats || importing}
          aria-describedby={blocked ? "import-blocked" : undefined}
          onClick={onImport}
        >
          Importer runes, sorts et objets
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
        {blocked && <span className="reason">import indisponible sans stats</span>}
        {importing && <span className="reason">import en cours…</span>}
        {!importing && importFailed && <span className="reason">L'import a échoué.</span>}
        {!importing && !importFailed && state.lastImport && <LastImportLine last={state.lastImport} />}
      </div>
    </section>
  );
}
