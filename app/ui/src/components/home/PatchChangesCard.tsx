import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { StatChange } from "../../generated/StatChange";
import { count } from "../../format";
import { t } from "../../i18n";
import { championName } from "../../profile-format";
import { statLabel } from "./stat-labels";
import { useServerCard } from "./useServerCard";

const num = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

/** Une stat qui bouge : flèche ET mot (jamais la couleur seule), sans rouge pour une baisse. */
function Stat({ s }: { s: StatChange }) {
  // Une stat inchangée n'est ni une hausse ni une baisse : omise.
  if (s.after === s.before) return null;
  const up = s.after > s.before;
  return (
    <li>
      <span>{statLabel(s.stat)}</span>
      <span className="mono">
        {num.format(s.before)} {"\u2192"} {num.format(s.after)}{" "}
        <span className={up ? "pc-up" : "pc-down"}>
          <span aria-hidden="true">{up ? "\u25b2" : "\u25bc"}</span>
          <span className="sr-only">{up ? t("patchchanges.up") : t("patchchanges.down")}</span>
        </span>
      </span>
    </li>
  );
}

export default function PatchChangesCard({ catalog }: { catalog: Catalog | null }) {
  const bridge = useBridge();
  const { state, retry } = useServerCard(() => bridge.getPatchChanges(), () => bridge.peek?.("getPatchChanges"));
  if (state.status === "absent") return null;
  const data = state.status === "ready" ? state.data : null;
  const title = data ? t("patchchanges.title", { patch: data.patch }) : t("patchchanges.titleNoPatch");
  return (
    <section className="card home-card" aria-labelledby="home-patchchanges">
      <div className="card-head">
        <h2 id="home-patchchanges" className="label">
          {title}
        </h2>
      </div>
      {state.status === "loading" ? (
        <p role="status" className="muted">
          {t("patchchanges.loading")}
        </p>
      ) : state.status === "failed" ? (
        <div className="home-empty">
          <p role="alert">{t("patchchanges.error")}</p>
          <button type="button" className="seg" onClick={retry}>
            {t("common.retry")}
          </button>
        </div>
      ) : data!.previousPatch === null ? (
        <p role="status" className="muted">
          {t("patchchanges.noPrevious")}
        </p>
      ) : data!.champions.length === 0 && data!.items.length === 0 ? (
        <p role="status" className="muted">
          {t("patchchanges.empty")}
        </p>
      ) : (
        <details className="pc-details">
          <summary>
            {t("patchchanges.summary", { champions: count(data!.champions.length), items: count(data!.items.length) })}
          </summary>
          {data!.champions.length > 0 && (
            <div className="home-list">
              <h3 className="label">{t("patchchanges.champions")}</h3>
              {data!.champions.map((c) => (
                <div key={c.championId} className="pc-entry">
                  <strong>{championName(catalog, c.championId, c.name)}</strong>
                  <ul>
                    {c.stats.map((s) => (
                      <Stat key={s.stat} s={s} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {data!.items.length > 0 && (
            <div className="home-list">
              <h3 className="label">{t("patchchanges.items")}</h3>
              {data!.items.map((i) => (
                <div key={i.itemId} className="pc-entry">
                  <strong>
                    {catalog?.itemNames[i.itemId] ?? i.name}
                    {i.kind !== "changed" && <span className="muted"> {"\u00b7"} {t(i.kind === "added" ? "patchchanges.added" : "patchchanges.removed")}</span>}
                  </strong>
                  {i.goldBefore !== null && i.goldAfter !== null && i.goldBefore !== i.goldAfter && (
                    <span className="muted mono">{t("patchchanges.gold", { before: count(i.goldBefore), after: count(i.goldAfter) })}</span>
                  )}
                  <ul>
                    {i.stats.map((s) => (
                      <Stat key={s.stat} s={s} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </details>
      )}
    </section>
  );
}
