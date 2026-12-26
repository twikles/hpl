import { tip } from "../../ui/Tips";
import Select from "../Select";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { count } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Collection } from "../../generated/Collection";
import type { Role } from "../../generated/Role";
import { t, plural } from "../../i18n";
import Icon from "../Icon";
import FilterColumn from "./FilterColumn";
import { DEFAULT_DIR, filterItems, groupItems, items, NO_FILTERS, rolesByChampion, sortItems, type Filters, type GroupBy, type SortBy, type SortDir, type View } from "./format";
import Results from "./Results";
import Summary from "./Summary";

type Size = "small" | "medium" | "large";
const SIZES: readonly Size[] = ["small", "medium", "large"];

/** Postes par champion d'après la tier list ; `"off"` quand le serveur n'en donne pas. */
function useChampionRoles() {
  const bridge = useBridge();
  const [roles, setRoles] = useState<Map<number, Set<Role>> | "off" | null>(null);
  useEffect(() => {
    let alive = true;
    bridge
      .getTierlist(null, null, null, null)
      .then((r) => alive && setRoles(r.entries.length ? rolesByChampion(r.entries) : "off"))
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (alive) setRoles("off");
      });
    return () => {
      alive = false;
    };
  }, [bridge]);
  return roles;
}

function Menu<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return (
    <div className="col-menu">
      <span>{label}</span>
      <Select<T> label={label} value={value} onChange={onChange} options={options.map(([v, text]) => ({ value: v, label: text }))} />
    </div>
  );
}

interface Props {
  collection: Collection;
  catalog: Catalog | null;
  view: View;
  /** Bandeau au-dessus de la progression (copie gardée). */
  notice?: ReactNode;
}

/** Colonne de filtres, puis progression, barre d'outils et cartes. */
export default function Browser({ collection, catalog, view, notice }: Props) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // `null` : le choix par défaut, qui dépend de la présence de dates.
  const [groupChoice, setGroup] = useState<GroupBy | null>(null);
  const [sortChoice, setSort] = useState<{ by: SortBy; dir: SortDir } | null>(null);
  const [size, setSize] = useState<Size>("medium");
  const roles = useChampionRoles();
  const search = useRef<HTMLInputElement>(null);

  const all = useMemo(() => items(collection, view, catalog), [collection, view, catalog]);
  const dated = all.some((i) => i.acquiredAt !== null);
  const skin = view === "skins";

  const groups: (readonly [GroupBy, string])[] = [["none", t("collection.group.none")]];
  if (dated) groups.push(["year", t("collection.group.byYear")]);
  if (skin) {
    groups.push(["champion", t("collection.champion")]);
    if (all.some((i) => i.line !== null)) groups.push(["line", t("collection.line")]);
    if (all.some((i) => i.rarity !== null)) groups.push(["rarity", t("collection.rarity")]);
  }
  const sorts: (readonly [SortBy, string])[] = [];
  if (dated) sorts.push(["acquired", t("collection.sort.acquired")]);
  sorts.push(["name", t("collection.sort.name")]);
  if (skin) {
    sorts.push(["champion", t("collection.champion")]);
    if (all.some((i) => i.rarity !== null)) sorts.push(["rarity", t("collection.rarity")]);
    if (all.some((i) => i.price !== null)) sorts.push(["price", t("collection.sort.price")]);
  }

  const fallback: GroupBy = dated ? "year" : "none";
  const group = groups.some(([v]) => v === groupChoice) ? groupChoice! : fallback;
  const first: SortBy = dated ? "acquired" : "name";
  const sort = sortChoice && sorts.some(([v]) => v === sortChoice.by) ? sortChoice : { by: first, dir: DEFAULT_DIR[first] };

  // Les filtres propres aux skins ne s'appliquent pas aux champions.
  const applied = skin ? filters : { ...NO_FILTERS, query: filters.query, status: filters.status, role: filters.role };
  const roleMap = roles === "off" ? null : roles;
  const list = sortItems(filterItems(all, applied, roleMap), sort.by, sort.dir);
  const key = JSON.stringify([view, applied, group, sort]);
  const direction = t(sort.dir === "asc" ? "collection.dir.asc" : "collection.dir.desc");

  return (
    <div className="col-layout">
      <FilterColumn searchRef={search} view={view} all={all} filters={applied} onChange={setFilters} roles={roles === null ? null : roles === "off" ? "off" : "on"} />
      <div className={`col-results ${size}`}>
        {notice}
        <Summary collection={collection} view={view} />
        <div className="col-toolbar">
          {/* Sans filtre, le compte est déjà dans le bilan au-dessus. */}
          <p aria-live="polite" className={list.length === all.length ? "sr-only" : undefined}>
            {t(`collection.count.${view}${plural(list.length) ? "" : "One"}`, { n: count(list.length) })}
          </p>
          <Menu<GroupBy> label={t("collection.group")} value={group} options={groups} onChange={setGroup} />
          <Menu label={t("collection.sort")} value={sort.by} options={sorts} onChange={(by) => setSort({ by, dir: DEFAULT_DIR[by] })} />
          <Menu<Size> label={t("collection.size")} value={size} options={SIZES.map((s) => [s, t(`collection.size.${s}`)] as const)} onChange={setSize} />
          <button
            type="button"
            className="col-dir"
            aria-label={direction}
            {...tip(direction)}
            onClick={() => setSort({ by: sort.by, dir: sort.dir === "asc" ? "desc" : "asc" })}
          >
            <Icon name={sort.dir === "asc" ? "sortAsc" : "sortDesc"} size={16} />
          </button>
        </div>
        <Results
          key={key}
          groups={groupItems(list, group, sort.by === "acquired" ? sort.dir : "desc")}
          skin={skin}
          onClear={
            applied.query
              ? () => {
                  setFilters({ ...filters, query: "" });
                  search.current?.focus();
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
