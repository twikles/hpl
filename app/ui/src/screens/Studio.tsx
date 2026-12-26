import Info from "../components/page/Info";
import { tip } from "../ui/Tips";
import { useTabKeys } from "../ui/tabs";
import { useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import Icon from "../components/Icon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { RANK_OPTIONS } from "../components/rank-options";
import Select from "../components/Select";
import { METRICS, SECTIONS } from "../components/studio/metrics";
import Overview from "../components/studio/Overview";
import StudioTable from "../components/studio/StudioTable";
import RoleIcon from "../components/tierlist/RoleIcon";
import { bracketTag, count, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import type { Bracket } from "../generated/Bracket";
import type { Role } from "../generated/Role";
import type { StudioBy } from "../generated/StudioBy";
import type { StudioResponse } from "../generated/StudioResponse";
import { t, dateFormat } from "../i18n";
import { profileErrorText } from "../profile-format";
import { setScene } from "../scene/store";
import type { TabProps } from "../tabs";

type Load = { key: string; data: StudioResponse[] | null; err?: unknown };

const dayFmt = dateFormat({ day: "2-digit", month: "2-digit" });

/** Une mesure à la fois, par champion ou par rang. */
export default function Studio({ state, catalog, onChampion }: TabProps) {
  const bridge = useBridge();
  const [id, setId] = useState("kills");
  const [by, setBy] = useState<StudioBy>("champion");
  // La vue d'ensemble remplace les mesures, sans perdre celle qui était choisie.
  const [overview, setOverview] = useState(false);
  const [role, setRole] = useState<Role | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [query, setQuery] = useState("");
  // `null` : le patch courant. La liste vient de la dernière réponse.
  const [patch, setPatch] = useState<string | null>(null);
  const [patches, setPatches] = useState<string[]>([]);
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);
  const entry = METRICS.find((m) => m.id === id)!;
  // Le sommaire dépasse la hauteur de l'écran : la mesure choisie revient sous les yeux.
  const top = useRef<HTMLElement>(null);
  const opened = useRef(id);
  useEffect(() => {
    if (opened.current === id) return;
    opened.current = id;
    top.current?.scrollIntoView?.({ block: "nearest" });
  }, [id]);
  const ready = state !== null;
  // Par rang, tous les rangs tant qu'aucune tranche n'est choisie ; par champion, celle du joueur.
  const tier = bracket ?? (by === "tier" ? null : (state?.bracket ?? null));
  const max = bracket || by === "tier" ? null : (state?.bracketMax ?? null);
  const key = `${id}:${by}:${role}:${tier}:${max}:${patch}:${attempt}`;

  useEffect(() => {
    if (!ready || overview) return;
    // Changement rapide : seule la réponse de la mesure affichée est prise.
    let alive = true;
    Promise.all(entry.metrics.map((m) => (patch ? bridge.getStudio(m, by, role, tier, max, patch) : bridge.getStudio(m, by, role, tier, max))))
      .then((data) => {
        if (!alive) return;
        setPatches(data[0]?.patches ?? []);
        setLoad({ key, data });
      })
      .catch((err: unknown) => {
        console.error("get_studio", err);
        if (alive) setLoad({ key, data: null, err });
      });
    return () => {
      alive = false;
    };
    // `key` résume la mesure et les filtres.
  }, [bridge, ready, key, overview]);

  // Sans champion à montrer, l'image s'efface.
  useEffect(() => {
    if (overview || by === "tier") setScene({ side: "veil" });
  }, [overview, by]);

  const current = load?.key === key ? load : null;
  // Autre filtre, même mesure : l'ancien tableau reste (grisé) jusqu'à la réponse.
  const usable = load?.data?.some((d) => d.rows.some((r) => r.games >= d.minGames)) && load.key.startsWith(`${id}:${by}:`);
  const answer = current ?? (usable ? load : null);
  const busy = !current && answer !== null;
  const search = useRef<HTMLInputElement>(null);
  const pickTab = (i: number) => {
    if (i === 2) return setOverview(true);
    setBy(i === 0 ? "champion" : "tier");
    setOverview(false);
  };
  const tabKeys = useTabKeys(3, overview ? 2 : by === "champion" ? 0 : 1, pickTab);
  const data = answer?.data ?? null;
  const head = data?.[0];
  // Chaque mesure a son début : sur une paire, le plus ancien des deux.
  const since = data?.flatMap((d) => (d.sinceMs === null ? [] : [d.sinceMs])) ?? [];

  return (
    <main className="page studio" aria-label={t("tab.studio")}>
      <PageHead title={t("tab.studio")}>
        <div className="pills" role="tablist" aria-label={t("studio.by")}>
          {(["champion", "tier"] as const).map((v, i) => (
            <button key={v} type="button" role="tab" {...tabKeys(i)} aria-selected={!overview && by === v} onClick={() => (setBy(v), setOverview(false))}>
              {t(v === "champion" ? "studio.byChampion" : "studio.byTier")}
            </button>
          ))}
          <button type="button" role="tab" {...tabKeys(2)} aria-selected={overview} onClick={() => setOverview(true)}>
            {t("studio.overview")}
          </button>
        </div>
      </PageHead>
      {overview ? (
        <Overview catalog={catalog} />
      ) : (
      <div className="studio-layout">
        <nav className="studio-nav" aria-label={t("studio.metrics")}>
          {SECTIONS.map((s) => (
            <div key={s.id} role="group" aria-label={t(s.label)}>
              <p>{t(s.label)}</p>
              {METRICS.filter((m) => m.section === s.id).map((m) => (
                <button key={m.id} type="button" aria-current={m.id === id ? "page" : undefined} onClick={() => setId(m.id)}>
                  {t(m.label)}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="studio-content">
          <header ref={top}>
            <h2 aria-label={t(entry.label)}>
              {t(entry.label)} <Info text={`${t(entry.why)}${entry.better !== "none" ? ` ${t(entry.better === "up" ? "studio.up" : "studio.down")}` : ""}`} />
            </h2>
          </header>
          <section className="studio-bar-filters" aria-label={t("studio.filters")}>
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
            <div className="tl-select">
              <Select<Bracket | ""> label={t("tierlist.bracket")} value={tier ?? "ALL"} onChange={(v) => v && setBracket(v)} options={RANK_OPTIONS} />
            </div>
            {patches.length > 1 && (
              <div className="tl-select">
                <Select label={t("studio.period")} value={patch ?? patches[0]!} onChange={(v) => setPatch(v === patches[0] ? null : v)} options={patches.map((p) => ({ value: p, label: t("champpage.patchChip", { patch: p }) }))} />
              </div>
            )}
            {by === "champion" && (
              <label className="tl-search">
                <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
                <input ref={search} type="search" value={query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
                <Icon name="search" size={15} />
              </label>
            )}
          </section>
          {!answer ? (
            <p className="studio-note" role="status">
              {t("common.loading")}
            </p>
          ) : !data || !head ? (
            <EmptyBox>
              <p role="alert">{answer.err === "not_found" ? t("studio.oldServer") : profileErrorText(answer.err)}</p>
              {answer.err !== "not_found" && (
                <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
                  {t("common.retry")}
                </button>
              )}
            </EmptyBox>
          ) : (
            <>
              <p className="sr-only">
                {[
                  t("champpage.patchChip", { patch: head.patch }),
                  bracketTag(head.bracket, head.bracketMax),
                  ...(since.length ? [t("studio.since", { date: dayFmt.format(Math.min(...since)) })] : []),
                  t("studio.min", { n: count(head.minGames) }),
                ].join(" · ")}
              </p>
              <StudioTable
                key={`${id}:${by}`}
                busy={busy}
                onClear={() => {
                  setQuery("");
                  search.current?.focus();
                }} entry={entry} by={by} data={data} query={query} catalog={catalog} onChampion={(champion) => onChampion(champion, role ?? undefined)} />
            </>
          )}
        </div>
      </div>
      )}
    </main>
  );
}
