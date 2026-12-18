import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AppState } from "../generated/AppState";
import type { LastImport } from "../generated/LastImport";
import type { PartResult } from "../generated/PartResult";
import { ago, nameOr, pct, STATS_ERROR_TEXT } from "../format";
import { t } from "../i18n";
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
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const r = last.result;
  const parts: [string, PartResult][] = [
    [t("runes.partRunes"), r.runes],
    [t("runes.partSpells"), r.spells],
    [t("runes.partItems"), r.items],
  ];
  return (
    <div className="last" role="status">
      <span>{t("runes.lastImport", { ago: ago(last.atMs, now) })}</span>
      <span className="sr-only">{t("runes.importSummary", { runes: mark(r.runes), spells: mark(r.spells), items: mark(r.items) })}</span>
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
        ? t("runes.loading")
        : t("runes.noStats");
  }

  return (
    <section className="col" aria-label={t("runes.aria")}>
      <div className="swap runes-body" key={`${state.selection?.championId ?? "x"}-${state.role ?? "x"}-${stats ? "s" : skeleton ? "l" : "n"}`}>
      <div className="runes-head">
        <h2>{t("runes.title")}</h2>
        {stats && (
          <span className="runes-meta">
            {t("runes.meta", { wr: pct(stats.runes.winRate), share: shareFmt.format(stats.games ? stats.runes.games / stats.games : 0) })}
          </span>
        )}
      </div>

      {stats && (stats.fromPreviousPatch || stats.lowData) && (
        <div className="flags">
          {stats.fromPreviousPatch && (
            <div className="banner" role="note">
              {t("runes.previousPatch")} <span className="mono muted">· {stats.patch}</span>
            </div>
          )}
          {stats.lowData && <span className="badge">{t("runes.lowData")}</span>}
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
            ).map(([style, perks], ti) => (
              <div className={ti === 0 ? "tree primary" : "tree"} key={style}>
                <div className="label tree-label">
                  <GameIcon src={runeIcon(style)} fallback={null} className="style-icon" />
                  {rune(style)}
                </div>
                {perks.map((id, i) => (
                  <div
                    className={ti === 0 && i === 0 ? "rune key" : "rune"}
                    key={id}
                    style={{ "--i": ti * 4 + i } as CSSProperties}
                  >
                    <GameIcon src={runeIcon(id)} fallback={<RuneIcon />} />
                    <span>{rune(id)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="shards">
            <span className="label">{t("runes.shards")}</span>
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
              {t("common.retry")}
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
          {t("runes.import")}
          {importing && <span className="import-progress" aria-hidden="true" />}
        </button>
        <label className="check">
          <input
            type="checkbox"
            checked={autoImport ?? false}
            disabled={autoImport === null}
            onChange={(e) => onAutoImport(e.target.checked)}
          />
          {t("runes.autoImport")}
        </label>
        {/* Ligne d'état à hauteur fixe : pas de saut de mise en page pendant l'import. */}
        {blocked ? (
          <div className="last">
            <span className="reason">{t("runes.importUnavailable")}</span>
          </div>
        ) : importing ? (
          <div className="last">
            <span className="reason">{t("runes.importing")}</span>
          </div>
        ) : importFailed ? (
          <div className="last">
            <span className="reason">{t("runes.importFailed")}</span>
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
