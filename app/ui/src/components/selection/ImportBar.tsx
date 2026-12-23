import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ago } from "../../format";
import type { LastImport } from "../../generated/LastImport";
import type { PartResult } from "../../generated/PartResult";
import { t } from "../../i18n";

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
      {r.runesError && <span className="import-why">{t("runes.why", { reason: r.runesError })}</span>}
      {r.spellsError && <span className="import-why">{t("runes.whySpells", { reason: r.spellsError })}</span>}
      {r.itemsError && <span className="import-why">{t("runes.whyItems", { reason: r.itemsError })}</span>}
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
    const timer = setTimeout(() => setFresh(null), 1200);
    return () => clearTimeout(timer);
  }, [last]);
  return fresh;
}

interface Props {
  last: LastImport | null;
  /** Import impossible : pas encore de stats. */
  blocked: boolean;
  autoImport: boolean | null;
  onAutoImport(v: boolean): void;
  importing: boolean;
  failed: boolean;
  onImport(): void;
}

export default function ImportBar({ last, blocked, autoImport, onAutoImport, importing, failed, onImport }: Props) {
  const fresh = useFreshImport(last);
  return (
    <div className="sx-import">
      <button
        type="button"
        className={`import${importing ? " busy" : ""}${fresh ? ` fresh-${fresh}` : ""}`}
        disabled={blocked || importing}
        aria-busy={importing || undefined}
        aria-describedby={blocked ? "import-blocked" : undefined}
        onClick={onImport}
      >
        {t("runes.import")}
        {importing && <span className="import-progress" aria-hidden="true" />}
      </button>
      <label className="check">
        <input type="checkbox" checked={autoImport ?? false} disabled={autoImport === null} onChange={(e) => onAutoImport(e.target.checked)} />
        {t("runes.autoImport")}
      </label>
      {/* Ligne d'état à hauteur fixe : pas de saut de mise en page pendant l'import. */}
      {blocked || importing || failed ? (
        <div className="last">
          <span className="reason">{t(blocked ? "runes.importUnavailable" : importing ? "runes.importing" : "runes.importFailed")}</span>
        </div>
      ) : last ? (
        <LastImportLine last={last} />
      ) : (
        <div className="last" aria-hidden="true" />
      )}
    </div>
  );
}
