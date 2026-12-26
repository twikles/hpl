import ClearSearch from "../components/tierlist/ClearSearch";
import { tip } from "../ui/Tips";
import { useTabKeys } from "../ui/tabs";
import { useFadeOnChange } from "../motion";
import useHeight from "../components/tierlist/useHeight";
import Select from "../components/Select";
import { RANK_OPTIONS } from "../components/rank-options";
import Icon from "../components/Icon";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useBridge } from "../bridge";
import EmptyBox from "../components/page/EmptyBox";
import Board from "../scene/Board";
import { setScene } from "../scene/store";
import DuoTab from "../components/tierlist/DuoTab";
import RoleIcon from "../components/tierlist/RoleIcon";
import TierTable from "../components/tierlist/TierTable";
import { TierSkeleton } from "./Skeletons";
import { buildRows, sortRows, type SortDir, type SortKey } from "../components/tierlist/format";
import type { Bracket } from "../generated/Bracket";
import type { Role } from "../generated/Role";
import type { TierListResponse } from "../generated/TierListResponse";
import { count, ROLE_BUTTONS, ROLE_LABEL, bracketTag } from "../format";
import { t } from "../i18n";
import { isTransient, useRetry } from "../retry";
import { championName, profileErrorText } from "../profile-format";
import type { TabProps, TierTab } from "../tabs";

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse; key: string };

const TABS: readonly TierTab[] = ["ranked", "duo"];

/** Tier list du patch : toutes les voies sont demandées une fois, voie et recherche filtrent côté écran. */
export default function TierList({ state, catalog, onSettings, onChampion, tierTab, onTierTab }: TabProps) {
  // Les files ARAM et Flex n'ont plus d'onglet ici : tout ce qui n'est pas Duo est le Classé.
  const tab: TierTab = tierTab === "duo" ? "duo" : "ranked";
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const [role, setRole] = useState<Role | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [known, setKnown] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>(DEFAULT_SORT);
  const [offMeta, setOffMeta] = useState(false);
  // Étagères ou tableau : gardé sur cette machine.
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "table" ? "table" : "board"));
  const chooseView = (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    setView(v);
  };
  const ready = state !== null;
  const tier = bracket ?? state?.bracket ?? null;
  const max = bracket ? null : (state?.bracketMax ?? null);

  const [asking, setAsking] = useState(false);
  const [tick] = useRetry(asking ? "pending" : load.status === "failed" && isTransient(load.err) ? "transient" : "done");
  const wanted = JSON.stringify([tier, max, patch, offMeta]);
  // Relance automatique : l'erreur reste à l'écran en attendant la réponse.
  const lastTick = useRef(tick);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const retrying = lastTick.current !== tick;
    lastTick.current = tick;
    // Le 5e paramètre n'est passé que coché : les autres écrans gardent l'appel simple.
    const query: Parameters<typeof bridge.getTierlist> = offMeta ? [null, tier, max, patch, true] : [null, tier, max, patch];
    const show = (data: TierListResponse) => {
      setKnown((k) => {
        const all = new Set([...k, data.patch, data.previousPatch ?? "", data.latestPatch ?? ""].filter(Boolean));
        return [...all].sort((a, b) => cmpPatch(b, a));
      });
      setLoad({ status: "ready", data, key: wanted });
    };
    // La dernière réponse s'affiche pendant qu'on redemande.
    const kept = bridge.peek?.("getTierlist", ...query);
    if (kept) show(kept);
    // Les lignes déjà à l'écran restent (grisées) ; le squelette ne sert qu'au premier chargement.
    else if (!retrying) setLoad((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    setAsking(true);
    bridge
      .getTierlist(...query)
      .then((data) => {
        if (!alive) return;
        setAsking(false);
        show(data);
      })
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (!alive) return;
        setAsking(false);
        if (!(kept && isTransient(err))) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, patch, nonce, offMeta, tick]);

  const data = load.status === "ready" ? load.data : null;
  const stale = load.status === "ready" && load.key !== wanted;
  const shownPatch = patch ?? (data?.patch || known[0] || "");
  const choosePatch = (next: string) => next && setPatch(next);
  const rows = useMemo(
    () =>
      data
        ? sortRows(
            buildRows({ entries: data.entries, role, query, nameOf: (id) => championName(catalog, id, "") }),
            sort.key,
            sort.dir,
          )
        : [],
    [data, role, query, catalog, sort],
  );

  const openChampion = (id: number, played?: Role) => onChampion(id, played);
  const switchTab = (next: TierTab) => {
    onTierTab?.(next);
    // Chaque onglet repart de son tri par défaut.
    setSort(DEFAULT_SORT);
  };
  const searchBox = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setQuery("");
    searchBox.current?.focus();
  };
  // Les tableaux ont besoin de toute la largeur : l'image s'efface.
  const flat = tab === "duo" || view === "table";
  useEffect(() => {
    if (flat) setScene({ side: "veil" });
    else setScene({ side: "right" });
  }, [flat]);
  // Les étagères suivent toujours le rang.
  const ranked = useMemo(() => sortRows(rows, "rank", "asc"), [rows]);
  const tabKeys = useTabKeys(TABS.length, TABS.indexOf(tab), (i) => switchTab(TABS[i]!));
  // Changement de voie ou de filtre : le tableau entier en fondu, pas de lignes qui volent.
  const fade = useFadeOnChange<HTMLElement>(`${role}:${data?.bracket}:${data?.patch}:${offMeta}`, ".bd-shelves, table");

  // La barre passe sur deux lignes selon la largeur : l'en-tête se colle sous sa hauteur réelle.
  const [barRef, barHeight] = useHeight<HTMLElement>();

  const names = query.trim() ? [...new Set(rows.map((r) => r.name))].slice(0, 8) : [];

  return (
    <main ref={fade} className={flat ? "tl flat" : "tl"} aria-label={t("tierlist.title")} style={barHeight ? ({ "--tl-bar-h": `${barHeight}px` } as CSSProperties) : undefined}>
      <header className="tl-head">
        <h1>{t("scene.tierlist")}</h1>
        <div className="pills" role="tablist" aria-label={t("tierlist.title")}>
          <button type="button" role="tab" {...tabKeys(0)} aria-selected={tab === "ranked"} onClick={() => switchTab("ranked")}>
            {t("tierlist.tab.ranked")}
          </button>
          <button type="button" role="tab" {...tabKeys(1)} aria-selected={tab === "duo"} onClick={() => switchTab("duo")}>
            {t("tierlist.tab.duo")}
          </button>
        </div>
        {tab === "ranked" && (
          <div className="pills" role="group" aria-label={t("scene.view")}>
            {(["board", "table"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => chooseView(v)}>
                {t(`scene.view.${v}`)}
              </button>
            ))}
          </div>
        )}
      </header>
      <section ref={barRef} className="tl-filters" aria-label={t("tierlist.filters")}>
        {tab === "ranked" && (
          <>
            <div className="pills icons" role="group" aria-label={t("tierlist.roles")}>
              {[null, ...ROLE_BUTTONS.map((b) => b.role)].map((r) => {
                const label = r ? ROLE_LABEL[r] : t("tierlist.allRoles");
                return (
                  <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} {...tip(label)} onClick={() => setRole(r)}>
                    <RoleIcon role={r} />
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="tl-select">
          <Select<Bracket | ""> label={t("tierlist.bracket")} value={tier ?? ""} onChange={(v) => v && setBracket(v)} options={RANK_OPTIONS} />
        </div>
        <div className="tl-select short">
          <Select
            label={t("tierlist.patch")}
            value={shownPatch}
            onChange={choosePatch}
            disabled={known.length === 0}
            options={[...(shownPatch === "" ? [{ value: "", label: known.length ? "—" : t("tierlist.patch"), disabled: true }] : []), ...known.map((p) => ({ value: p, label: p }))]}
          />
        </div>
        {tab === "ranked" && (
          <>
            <label className="tl-switch" {...tip(t("tierlist.offMetaWhy"))}>
              <input type="checkbox" role="switch" checked={offMeta} onChange={(e) => setOffMeta(e.target.checked)} aria-description={t("tierlist.offMetaWhy")} />
              {t("tierlist.offMeta")}
            </label>
            <label className="tl-search">
              <span className="sr-only">{t("tierlist.search")}</span>
              <input ref={searchBox} type="search" list="tl-names" value={query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
              <datalist id="tl-names">
                {names.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <Icon name="search" size={15} />
            </label>
          </>
        )}
      </section>

      {tab === "duo" ? (
        tier && <DuoTab tier={tier} max={max} patch={patch} catalog={catalog} onChampion={openChampion} />
      ) : load.status === "failed" ? (
        <EmptyBox>
          <p role="alert">{load.err === "unreachable" ? t("tierlist.unreachable") : profileErrorText(load.err)}</p>
          <div className="home-actions">
            <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
              {t("common.retry")}
            </button>
            <button type="button" className="seg wide" onClick={() => onSettings("server")}>
              {t("common.openSettings")}
            </button>
          </div>
        </EmptyBox>
      ) : !data || (stale && data.entries.length === 0) ? (
        <TierSkeleton label={t("tierlist.loading")} />
      ) : (
        <>
          {data.entries.length === 0 ? (
            <EmptyBox>
              <p role="status">{t("tierlist.empty")}</p>
            </EmptyBox>
          ) : rows.length === 0 ? (
            <EmptyBox actions={query && <ClearSearch onClear={clearSearch} />}>
              <p role="status">{t("tierlist.noMatch")}</p>
            </EmptyBox>
          ) : view === "board" ? (
            <Board busy={stale} rows={ranked} catalog={catalog} hasPrevious={data.previousPatch !== null} onChampion={openChampion} />
          ) : (
            <TierTable busy={stale} rows={rows} catalog={catalog} sort={sort} onSort={(key, dir) => setSort({ key, dir })} hasPrevious={data.previousPatch !== null} onChampion={openChampion} />
          )}
          <p className="sr-only">
            {t("tierlist.sub", { patch: data.patch, n: count(data.matches), bracket: bracketTag(data.bracket, data.bracketMax) })}
            {data.previousPatch === null && <> {t("tierlist.noPrevious")}</>}
          </p>
        </>
      )}
    </main>
  );
}

type View = "board" | "table";
const VIEW_KEY = "hpl.tierView";

/** Le tri par tier : même ordre que le rang, la flèche sur la colonne Tier. */
const DEFAULT_SORT: { key: SortKey; dir: SortDir } = { key: "grade", dir: "desc" };

/** Compare deux patchs `26.10` / `26.9` numériquement. */
function cmpPatch(a: string, b: string): number {
  const [a1 = 0, a2 = 0] = a.split(".").map(Number);
  const [b1 = 0, b2 = 0] = b.split(".").map(Number);
  return a1 - b1 || a2 - b2;
}
