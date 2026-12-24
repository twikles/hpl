import ClearSearch from "../components/tierlist/ClearSearch";
import { tip } from "../ui/Tips";
import { useTabKeys } from "../ui/tabs";
import { useFadeOnChange } from "../motion";
import useHeight from "../components/tierlist/useHeight";
import Glider from "../components/Glider";
import Select from "../components/Select";
import { RANK_OPTIONS } from "../components/rank-options";
import Icon from "../components/Icon";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useBridge } from "../bridge";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import DuoTab from "../components/tierlist/DuoTab";
import ModeTab from "../components/tierlist/ModeTab";
import RoleIcon from "../components/tierlist/RoleIcon";
import TierTable from "../components/tierlist/TierTable";
import { MODE_LABEL } from "../components/tierlist/mode-format";
import { TierSkeleton } from "./Skeletons";
import { buildRows, sortRows, type SortDir, type SortKey } from "../components/tierlist/format";
import { ENOUGH_MATCHES } from "../components/home/format";
import type { Bracket } from "../generated/Bracket";
import type { Role } from "../generated/Role";
import type { TierListResponse } from "../generated/TierListResponse";
import { count, ROLE_BUTTONS, ROLE_LABEL, bracketTag } from "../format";
import { t, dateFormat } from "../i18n";
import { isTransient, useRetry } from "../retry";
import { championName, profileErrorText } from "../profile-format";
import type { TabProps, TierTab } from "../tabs";

/** `asked` : la période demandée avec cette réponse (`null` = un patch). */
type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse; asked: number | null; key: string };

const PERIODS = [7, 14, 30] as const;
const TABS: readonly TierTab[] = ["ranked", "aram", "flex", "duo"];
const DAY_MS = 86_400_000;
const sinceFmt = dateFormat({ day: "numeric", month: "short" });

/** Tier list du patch : toutes les voies sont demandées une fois, voie et recherche filtrent côté écran. */
export default function TierList({ state, catalog, onSettings, onChampion, tierTab: tab = "ranked", onTierTab, onAramFor }: TabProps) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const [role, setRole] = useState<Role | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [known, setKnown] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "rank", dir: "asc" });
  const [offMeta, setOffMeta] = useState(false);
  const ready = state !== null;
  const tier = bracket ?? state?.bracket ?? null;
  const max = bracket ? null : (state?.bracketMax ?? null);

  const [asking, setAsking] = useState(false);
  const [tick] = useRetry(asking ? "pending" : load.status === "failed" && isTransient(load.err) ? "transient" : "done");
  const wanted = JSON.stringify([tier, max, patch, offMeta, days]);
  // Relance automatique : l'erreur reste à l'écran en attendant la réponse.
  const lastTick = useRef(tick);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const retrying = lastTick.current !== tick;
    lastTick.current = tick;
    // Le 5e paramètre n'est passé que coché : les autres écrans gardent l'appel simple.
    const query: Parameters<typeof bridge.getTierlist> = days ? [null, tier, max, null, offMeta, days] : offMeta ? [null, tier, max, patch, true] : [null, tier, max, patch];
    const show = (data: TierListResponse) => {
      setKnown((k) => {
        // Sur une période, `patch` est vide.
        const all = new Set([...k, data.patch, data.previousPatch ?? "", data.latestPatch ?? ""].filter(Boolean));
        return [...all].sort((a, b) => cmpPatch(b, a));
      });
      setLoad({ status: "ready", data, asked: days, key: wanted });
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
  }, [bridge, ready, tier, max, patch, nonce, offMeta, days, tick]);

  const data = load.status === "ready" ? load.data : null;
  const asked = load.status === "ready" ? load.asked : null;
  const stale = load.status === "ready" && load.key !== wanted;
  // Un ancien serveur ignore `days` : rien ne doit alors parler de période.
  const period = asked !== null && data?.days === asked ? asked : null;
  const since = period && data?.sinceMs != null ? data.sinceMs : null;
  const partial = period !== null && since !== null && since - (Date.now() - period * DAY_MS) > DAY_MS;
  // La période et le patch s'excluent : sur une période, aucun patch n'est désigné.
  const shownPatch = days && tab === "ranked" ? "" : (patch ?? (data?.patch || known[0] || ""));
  const choosePatch = (next: string) => {
    if (!next) return;
    setPatch(next);
    setDays(null);
  };
  const choosePeriod = (next: number | null) => {
    setDays(next);
    if (next) setPatch(null);
  };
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

  const mode = tab === "aram" || tab === "flex" ? tab : null;
  const openChampion = (id: number, played?: Role) => {
    onChampion(id, played);
    if (tab === "aram") onAramFor?.(id);
  };
  const switchTab = (next: TierTab) => {
    onTierTab?.(next);
    // Chaque onglet repart de son tri par défaut.
    setSort({ key: "rank", dir: "asc" });
  };
  const searchBox = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setQuery("");
    searchBox.current?.focus();
  };
  const tabKeys = useTabKeys(TABS.length, TABS.indexOf(tab), (i) => switchTab(TABS[i]!));
  // Changement de voie ou de filtre : le tableau entier en fondu, pas de lignes qui volent.
  const fade = useFadeOnChange<HTMLElement>(`${role}:${data?.bracket}:${data?.patch}:${offMeta}:${data?.days}`, "table");

  // La barre passe sur deux lignes selon la largeur : l'en-tête se colle sous sa hauteur réelle.
  const [barRef, barHeight] = useHeight<HTMLElement>();

  const names = query.trim() ? [...new Set(rows.map((r) => r.name))].slice(0, 8) : [];

  return (
    <main ref={fade} className="page tierlist" aria-label={t("tierlist.title")} style={barHeight ? ({ "--tl-bar-h": `${barHeight}px` } as CSSProperties) : undefined}>
      <PageHead icon={<Icon name="tierlist" size={22} />} title={t("tab.tierlist")} subtitle={t("page.tierlist.sub")}>
        <div className="tl-tabs" role="tablist" aria-label={t("tierlist.title")}>
            <Glider />
          <button type="button" role="tab" {...tabKeys(0)} aria-selected={tab === "ranked"} onClick={() => switchTab("ranked")}>
            {t("tierlist.tab.ranked")}
          </button>
          {(["aram", "flex"] as const).map((m, i) => (
            <button key={m} type="button" role="tab" {...tabKeys(i + 1)} aria-selected={tab === m} onClick={() => switchTab(m)}>
              {t(MODE_LABEL[m])}
            </button>
          ))}
          <button type="button" role="tab" {...tabKeys(3)} aria-selected={tab === "duo"} onClick={() => switchTab("duo")}>
            {t("tierlist.tab.duo")}
          </button>
        </div>
      </PageHead>
      <section ref={barRef} className={mode ? "tl-bar mode" : "tl-bar"} aria-label={t("tierlist.filters")}>
        {(tab === "ranked" || tab === "flex") && (
          <div className="tl-roles" role="group" aria-label={t("tierlist.roles")}>
            {[null, ...ROLE_BUTTONS.map((b) => b.role)].map((r) => {
              const label = r ? ROLE_LABEL[r] : t("tierlist.allRoles");
              return (
                <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} {...tip(label)} onClick={() => setRole(r)}>
                  <RoleIcon role={r} />
                </button>
              );
            })}
          </div>
        )}
        {!mode && (
          <>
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
          </>
        )}
        {tab === "ranked" && (
          <div className="st-segment tl-days" role="group" aria-label={t("tierlist.period")}>
            <Glider />
            {[null, ...PERIODS].map((d) => (
              <button key={d ?? 0} type="button" aria-pressed={days === d} onClick={() => choosePeriod(d)}>
                {d ? t("tierlist.days", { n: d }) : t("tierlist.patch")}
              </button>
            ))}
          </div>
        )}
        {tab === "ranked" && (
          <>
            <label className="tl-switch">
              <input type="checkbox" role="switch" checked={offMeta} onChange={(e) => setOffMeta(e.target.checked)} />
              {t("tierlist.offMeta")}
              <span className="tl-help" {...tip(t("tierlist.offMetaWhy"))} aria-hidden="true">
                ?
              </span>
            </label>
          </>
        )}
        {tab !== "duo" && (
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
        )}
      </section>

      {mode ? (
        // Une file = un composant : ni réponse ni tri d'une autre.
        <ModeTab key={mode} onClear={clearSearch} mode={mode} role={mode === "flex" ? role : null} query={query} catalog={catalog} onChampion={(id) => openChampion(id, mode === "flex" ? (role ?? undefined) : undefined)} />
      ) : tab === "duo" ? (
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
          {data.matches < ENOUGH_MATCHES && (
            <p className="page-warn" role="status">
              {t("tierlist.fill", { n: count(ENOUGH_MATCHES - data.matches) })}
            </p>
          )}
          {asked !== null && period === null && (
            <p className="page-warn" role="status">
              {t("tierlist.periodIgnored", { patch: data.patch })}
            </p>
          )}
          {period !== null && (
            <p className="tl-period" role="status">
              {since === null ? t("tierlist.periodEmpty", { n: period }) : t("tierlist.periodSince", { date: sinceFmt.format(since), n: count(data.matches) })}
              {partial && <> {t("tierlist.periodPartial", { n: period })}</>}
            </p>
          )}
          {data.entries.length === 0 ? (
            <EmptyBox>
              <p role="status">{t("tierlist.empty")}</p>
            </EmptyBox>
          ) : rows.length === 0 ? (
            <EmptyBox actions={query && <ClearSearch onClear={clearSearch} />}>
              <p role="status">{t("tierlist.noMatch")}</p>
            </EmptyBox>
          ) : (
            <TierTable busy={stale} rows={rows} catalog={catalog} sort={sort} onSort={(key, dir) => setSort({ key, dir })} hasPrevious={period === null && data.previousPatch !== null} onChampion={openChampion} />
          )}
          {period === null ? (
            <p className="tl-foot">
              {t("tierlist.sub", { patch: data.patch, n: count(data.matches), bracket: bracketTag(data.bracket, data.bracketMax) })}
              {data.previousPatch === null && <> {t("tierlist.noPrevious")}</>}
            </p>
          ) : (
            since !== null && (
              <p className="tl-foot">{t("tierlist.subPeriod", { date: sinceFmt.format(since), n: count(data.matches), bracket: bracketTag(data.bracket, data.bracketMax) })}</p>
            )
          )}
        </>
      )}
    </main>
  );
}

/** Compare deux patchs `26.10` / `26.9` numériquement. */
function cmpPatch(a: string, b: string): number {
  const [a1 = 0, a2 = 0] = a.split(".").map(Number);
  const [b1 = 0, b2 = 0] = b.split(".").map(Number);
  return a1 - b1 || a2 - b2;
}
