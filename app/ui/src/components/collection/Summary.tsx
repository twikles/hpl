import Info from "../page/Info";
import { count, pct } from "../../format";
import type { Collection } from "../../generated/Collection";
import { t } from "../../i18n";
import { rp, shopValue, type View } from "./format";

/** Bandeau : possédés / total et complétion ; à droite, la valeur au prix boutique des skins. */
export default function Summary({ collection, view }: { collection: Collection; view: View }) {
  const list = view === "skins" ? collection.skins : collection.champions;
  const owned = list.filter((x) => x.owned).length;
  const label = t(view === "skins" ? "collection.ownedSkins" : "collection.ownedChampions");
  const value = view === "skins" ? shopValue(collection.skins) : null;
  return (
    <section className="col-summary" aria-label={t("collection.summary")}>
      <div className="col-progress">
        <p>
          <strong>{count(owned)}</strong> <span className="muted">/ {count(list.length)}</span>
        </p>
        <progress value={owned} max={list.length} aria-label={label} />
        <small className="sr-only">{t("collection.completed", { label, pct: pct(list.length ? owned / list.length : 0) })}</small>
      </div>
      {value && (
        <div className="col-value">
          <p>
            <strong>{rp(value.rp)}</strong>
            <Info text={[t("collection.value"), value.unpriced > 0 && t("collection.unpriced", { n: count(value.unpriced) })].filter(Boolean).join(" · ")} />
          </p>
        </div>
      )}
    </section>
  );
}
