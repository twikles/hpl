import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useBridge } from "../../bridge";
import { count, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Collection } from "../../generated/Collection";
import type { Role } from "../../generated/Role";
import { t } from "../../i18n";
import EmptyBox from "../page/EmptyBox";
import RoleFilter from "../page/RoleFilter";
import Cards from "./Cards";
import { facetOptions, FACETS, items, NO_PICKS, rolesByChampion, select, shopValue, type Picks, type Status, type View } from "./format";

/** Cartes par page : au-delà, plus de 1500 skins alourdiraient l'affichage. */
const PAGE_SIZE = 60;
const VIEWS: readonly View[] = ["champions", "skins"];
const STATUSES: readonly Status[] = ["all", "owned", "missing"];
/** Onglet visé par chaque touche, à partir de l'onglet courant. */
const TAB_TARGET: Readonly<Record<string, (at: number, n: number) => number>> = {
  ArrowRight: (at, n) => (at + 1) % n,
  ArrowLeft: (at, n) => (at - 1 + n) % n,
  Home: () => 0,
  End: (_, n) => n - 1,
};

function Progress({ label, list }: { label: string; list: readonly { owned: boolean }[] }) {
  const owned = list.filter((x) => x.owned).length;
  return (
    <div className="col-progress">
      <span className="label">{label}</span>
      <strong>{t("collection.progress", { owned: count(owned), total: count(list.length) })}</strong>
      <span className="muted">{pct(list.length ? owned / list.length : 0)}</span>
      <progress value={owned} max={list.length} aria-label={label} />
    </div>
  );
}

/** Valeur au prix boutique : seulement si le client donne des prix, et avec ses trous. */
function ShopValue({ collection }: { collection: Collection }) {
  const value = shopValue(collection.skins);
  if (!value) return null;
  return (
    <div className="col-progress">
      <span className="label">{t("collection.value")}</span>
      <strong>{t("collection.rp", { n: count(value.rp) })}</strong>
      <small className="muted">
        {t(value.priced === 1 ? "collection.valueNoteOne" : "collection.valueNote", {
          priced: count(value.priced),
          unpriced: count(value.unpriced),
        })}
      </small>
    </div>
  );
}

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

/** Compteurs, onglets, filtres et grille paginée d'une collection lue. */
export default function Browser({ collection, catalog }: { collection: Collection; catalog: Catalog | null }) {
  const [view, setView] = useState<View>("champions");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [role, setRole] = useState<Role | null>(null);
  const [picks, setPicks] = useState<Picks>(NO_PICKS);
  const roles = useChampionRoles();
  const tabs = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const all = useMemo(() => items(collection, view, catalog), [collection, view, catalog]);
  const skins = useMemo(() => items(collection, "skins", catalog), [collection, catalog]);
  const facets = useMemo(() => FACETS.map((id) => ({ id, options: facetOptions(skins, id) })), [skins]);
  // Une valeur disparue après une relecture ne filtre plus ; l'onglet Champions les ignore toutes.
  const applied = { ...NO_PICKS };
  if (view === "skins") {
    for (const f of facets) if (f.options.some((o) => o.value === picks[f.id])) applied[f.id] = picks[f.id];
  }
  const appliedKey = FACETS.map((f) => applied[f]).join("|");
  const roleMap = roles === "off" ? null : roles;
  const list = useMemo(
    () => select(all, { query, status, role, picks: applied, roles: roleMap }),
    // `appliedKey` résume `applied`, recréé à chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, query, status, role, appliedKey, roleMap],
  );

  // Tout changement de filtre ramène à la première page.
  const key = [view, query, status, role, appliedKey].join("|");
  const [pager, setPager] = useState({ key, page: 0 });
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = pager.key === key ? Math.min(pager.page, pages - 1) : 0;
  const go = (next: number) => {
    if (next < 0 || next >= pages) return;
    setPager({ key, page: next });
    panel.current?.scrollIntoView?.({ block: "start" });
  };

  const onTabKey = (e: KeyboardEvent) => {
    const to = TAB_TARGET[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = VIEWS[to(VIEWS.indexOf(view), VIEWS.length)]!;
    setView(next);
    tabs.current?.querySelector<HTMLButtonElement>(`#col-tab-${next}`)?.focus();
  };

  return (
    <>
      <div className="col-totals">
        <Progress label={t("collection.ownedChampions")} list={collection.champions} />
        <Progress label={t("collection.ownedSkins")} list={collection.skins} />
        <ShopValue collection={collection} />
      </div>
      <div ref={tabs} className="col-tabs" role="tablist" aria-label={t("collection.tabs")} onKeyDown={onTabKey}>
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            id={`col-tab-${v}`}
            aria-selected={view === v}
            aria-controls="col-panel"
            tabIndex={view === v ? 0 : -1}
            onClick={() => setView(v)}
          >
            {t(`collection.${v}`)}
          </button>
        ))}
      </div>
      <section className="filterbar" aria-label={t("collection.filters")}>
        <div className="seg-group" role="group" aria-label={t("collection.status")}>
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
              {t(`collection.status.${s}`)}
            </button>
          ))}
        </div>
        {roles !== null && roles !== "off" && (
          <RoleFilter label={t("collection.roles")} allLabel={t("collection.allRoles")} value={role} onChange={setRole} />
        )}
        {view === "skins" &&
          facets.map(
            ({ id, options }) =>
              options.length > 0 && (
                <label key={id} className="field-pill">
                  <span className="label">{t(`collection.facet.${id}`)}</span>
                  <select value={applied[id]} onChange={(e) => setPicks({ ...picks, [id]: e.target.value })}>
                    <option value="">{t(`collection.facet.${id}.all`)}</option>
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {t("collection.option", { label: o.label, owned: count(o.owned), total: count(o.total) })}
                      </option>
                    ))}
                  </select>
                </label>
              ),
          )}
        <label className="field-pill search">
          <span className="sr-only">{t("collection.search")}</span>
          <input type="search" value={query} placeholder={t("collection.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </section>
      <div className="page-note">
        {roles === "off" && <p>{t("collection.rolesOff")}</p>}
        <p aria-live="polite">{t(list.length === 1 ? "collection.resultsOne" : "collection.results", { n: count(list.length) })}</p>
      </div>
      <div ref={panel} id="col-panel" role="tabpanel" tabIndex={0} aria-labelledby={`col-tab-${view}`}>
        {list.length === 0 ? (
          <EmptyBox>
            <p>{t("collection.none")}</p>
          </EmptyBox>
        ) : (
          <Cards list={list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)} />
        )}
      </div>
      {pages > 1 && (
        <nav className="lad-pager" aria-label={t("collection.pager")}>
          <button type="button" className="seg wide" aria-disabled={page === 0} onClick={() => go(page - 1)}>
            {t("collection.previous")}
          </button>
          <span aria-live="polite">{t("collection.page", { page: page + 1, pages })}</span>
          <button type="button" className="seg wide" aria-disabled={page >= pages - 1} onClick={() => go(page + 1)}>
            {t("collection.next")}
          </button>
        </nav>
      )}
    </>
  );
}
