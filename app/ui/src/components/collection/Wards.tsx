import { tip } from "../../ui/Tips";
import { useState } from "react";
import { count, pct } from "../../format";
import type { Collection } from "../../generated/Collection";
import type { CollectionWard } from "../../generated/CollectionWard";
import { t, LANG } from "../../i18n";
import Icon from "../Icon";
import EmptyBox from "../page/EmptyBox";
import { fold } from "../tierlist/format";
import type { Status } from "./format";
import Pic from "../Pic";

const STATUSES: readonly Status[] = ["all", "owned", "missing"];

const order = (a: CollectionWard, b: CollectionWard) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name, LANG);

/** Wards du compte : recherche, possédées / manquantes, progression et grille. */
export default function Wards({ collection, notice }: { collection: Collection; notice?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  // `?? null` : un cœur plus ancien n'envoie pas le champ.
  const wards = collection.wards ?? null;
  if (wards === null)
    return (
      <>
        {notice}
        <div className="col-unread">
          <EmptyBox>
            <p role="status">{t("collection.wardsUnread")}</p>
          </EmptyBox>
        </div>
      </>
    );

  const owned = wards.filter((w) => w.owned).length;
  const needle = fold(query.trim());
  const list = wards
    .filter((w) => (status === "all" || w.owned === (status === "owned")) && fold(w.name).includes(needle))
    .sort(order);

  return (
    <div className="col-layout">
      <aside className="col-filters" aria-label={t("collection.filters")}>
        <label className="col-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            aria-label={t("collection.wardSearch")}
            value={query}
            placeholder={t("collection.wardPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="col-status" role="group" aria-label={t("collection.status")}>
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
              {t(`collection.wardStatus.${s}`)}
            </button>
          ))}
        </div>
      </aside>
      <div className="col-results">
        {notice}
        <section className="col-summary" aria-label={t("collection.summary")}>
          <div className="col-progress">
            <p role="status">
              <strong>{count(owned)}</strong> <span className="muted">/ {count(wards.length)}</span>
            </p>
            <progress value={owned} max={wards.length} aria-label={t("collection.ownedWards")} />
            <small className="sr-only">{t("collection.completed", { label: t("collection.ownedWards"), pct: pct(owned / Math.max(1, wards.length)) })}</small>
          </div>
        </section>
        {list.length === 0 ? (
          <EmptyBox>
            <p role="status">{t("collection.wardNone")}</p>
          </EmptyBox>
        ) : (
          <ul className="col-wards" aria-label={t("collection.wards")}>
            {list.map((w) => (
              <li key={w.id} {...tip(w.name)} className={w.owned ? "col-ward" : "col-ward missing"}>
                <Pic src={w.image ?? undefined} loading="lazy" decoding="async" fallback={<Icon name={w.owned ? "eye" : "lock"} size={28} />} />
                <strong>{w.name}</strong>
                {!w.owned && <span className="sr-only">{t("collection.wardMissing")}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
