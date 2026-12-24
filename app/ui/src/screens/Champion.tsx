import { useRef } from "react";
import Glider from "../components/Glider";
import { tip } from "../ui/Tips";
import { leaving, usePresence } from "../ui/presence";
import { useDismiss } from "../ui/dismiss";
import { useFadeOnChange } from "../motion";
import Select from "../components/Select";
import { RANK_OPTIONS } from "../components/rank-options";
import Icon from "../components/Icon";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import ProBuilds from "../components/pro/ProBuilds";
import BuildSection from "../components/champion/BuildSection";
import { ByDuration, Daily } from "../components/champion/Curves";
import Souls from "../components/champion/Souls";
import Sheet from "../components/champion/Sheet";
import TopPlayers from "../components/champion/TopPlayers";
import ModeStats from "../components/champion/ModeStats";
import Matchups, { edge, isAllRanks, stepNote, tooFew } from "../components/champion/Matchups";
import { AllRunes, Averages, SlotItems, Tables } from "../components/champion/Tables";
import { statLabel } from "../components/home/stat-labels";
import EmptyBox from "../components/page/EmptyBox";
import Grade from "../components/page/Grade";
import PageHead from "../components/page/PageHead";
import RoleIcon from "../components/tierlist/RoleIcon";
import { roleShares } from "../components/tierlist/format";
import { ChampionSkeleton } from "./Skeletons";
import type { Ability } from "../generated/Ability";
import type { Bracket } from "../generated/Bracket";
import type { ChampionChange } from "../generated/ChampionChange";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionPlayers } from "../generated/ChampionPlayers";
import type { ChampionSouls } from "../generated/ChampionSouls";
import type { ChampionStats } from "../generated/ChampionStats";
import type { ChampionSynergies } from "../generated/ChampionSynergies";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { RankAverages } from "../generated/RankAverages";
import type { Role } from "../generated/Role";
import type { TierListResponse } from "../generated/TierListResponse";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import { t, LOCALE, numberFormat } from "../i18n";
import { championImage, championName, profileErrorText } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse; key: string };

const num = numberFormat({ maximumFractionDigits: 2 });

/** `undefined` : en cours ; `null` : aucune donnée, route absente ou serveur en erreur. */
function useFetched<T>(run: (() => Promise<T>) | null, deps: readonly unknown[], peek?: () => T | undefined): T | null | undefined {
  const [value, setValue] = useState<{ key: string; data: T | null; err?: unknown }>();
  const key = JSON.stringify(deps);
  const current = value && value.key === key ? value : undefined;
  const [tick] = useRetry(current === undefined ? "pending" : isTransient(current.err) ? "transient" : "done");
  useEffect(() => {
    if (!run) return;
    let alive = true;
    run()
      .then((data) => alive && setValue({ key, data }))
      .catch((err: unknown) => {
        console.error("champion", err);
        if (alive) setValue({ key, data: null, err });
      });
    return () => {
      alive = false;
    };
    // `key` résume les entrées de `run`.
  }, [key, run === null, tick]);
  // En attendant (ou serveur injoignable) : la dernière réponse gardée.
  if (run && (current === undefined || isTransient(current.err))) return peek?.() ?? current?.data;
  return current?.data;
}

/** Page d'un champion : identité, filtres, chiffres, build, duels, courbes et tableaux. */
export default function Champion({ state, catalog, championId, championRole, fromSelection, onNavigate, onChampion, onSearch, onOtps, aramFor, onAramFor }: TabProps) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [changes, setChanges] = useState<{ patch: string; change: ChampionChange | null } | null>(null);
  const [picked, setPicked] = useState<{ champion: number; role: Role } | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [hovered, setHovered] = useState<Ability | null>(null);
  const [finder, setFinder] = useState(false);
  const versusButton = useRef<HTMLButtonElement>(null);
  const finderBox = useRef<HTMLDivElement>(null);
  const finderInput = useRef<HTMLInputElement>(null);
  useDismiss(finder, [versusButton, finderBox], () => setFinder(false));
  const panel = usePresence(finder);
  useEffect(() => {
    if (finder) finderInput.current?.focus();
  }, [finder]);
  const [importFailed, setImportFailed] = useState<number | null>(null);
  const [proOnly, setProOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [versus, setVersus] = useState<{ champion: number; id: number } | null>(null);
  const ready = state !== null && championId !== null;
  const tier = bracket ?? state?.bracket ?? null;
  const max = bracket ? null : (state?.bracketMax ?? null);
  const wanted = `${tier}/${max}`;
  const [tick, retry] = useRetry(
    load.status === "loading" ? "pending" : load.status === "failed" && isTransient(load.err) ? "transient" : "done",
  );

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const kept = bridge.peek?.("getTierlist", null, tier, max, null, true);
    // Changement de tranche : les chiffres restent (grisés) ; le squelette ne sert qu'au début.
    if (kept) setLoad({ status: "ready", data: kept, key: wanted });
    else setLoad((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    bridge
      .getTierlist(null, tier, max, null, true)
      .then((data) => alive && setLoad({ status: "ready", data, key: wanted }))
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (alive && !(kept && isTransient(err))) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, championId, tick]);

  // Changements du patch : facultatif (ancien serveur ou erreur : la section n'apparaît pas).
  useEffect(() => {
    if (championId === null) return;
    let alive = true;
    setChanges(null);
    bridge
      .getPatchChanges()
      .then((p) => alive && setChanges({ patch: p.patch, change: p.champions.find((c) => c.championId === championId) ?? null }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge, championId]);

  const mine = load.status === "ready" ? load.data.entries.filter((e) => e.championId === championId).sort((a, b) => b.games - a.games) : [];
  // Une voie demandée que le champion ne joue pas ne montrerait que des tirets.
  const asked = championRole && (mine.length === 0 || mine.some((e) => e.role === championRole)) ? championRole : null;
  const role: Role | null = (picked && picked.champion === championId ? picked.role : null) ?? asked ?? mine[0]?.role ?? null;
  const on = ready && role !== null ? championId : null;
  const at = [championId, role, tier, max];
  const stats = useFetched<ChampionStats>(on === null ? null : () => bridge.getChampionStats(on, role!, tier, max), at, () => bridge.peek?.("getChampionStats", on!, role!, tier, max));
  const details = useFetched<ChampionDetails>(on === null ? null : () => bridge.getChampionDetails(on, role, tier, max), at, () => bridge.peek?.("getChampionDetails", on!, role, tier, max));
  const duels = useFetched<MatchupsResponse>(on === null ? null : () => bridge.getChampionMatchups(on, role, tier, max, true), at, () => bridge.peek?.("getChampionMatchups", on!, role, tier, max, true));
  const allies = useFetched<ChampionSynergies>(on === null ? null : () => bridge.getChampionSynergies(on, role, tier, max), at, () => bridge.peek?.("getChampionSynergies", on!, role, tier, max));
  const averages = useFetched<RankAverages>(on === null ? null : () => bridge.getChampionAverages(on, role!, tier, max), at, () => bridge.peek?.("getChampionAverages", on!, role!, tier, max));
  // 404 (serveur ancien, rien de collecté) : « en cours » ; une autre erreur ne l'affirme pas.
  const souls = useFetched<ChampionSouls | "none">(
    on === null ? null : () => bridge.getChampionSouls(on, role, tier, max).catch((err: unknown) => (err === "not_found" ? "none" : Promise.reject(err))),
    at,
    () => bridge.peek?.("getChampionSouls", on!, role, tier, max),
  );
  // Tous rôles et tous rangs : la liste ne dépend que du champion.
  const players = useFetched<ChampionPlayers | "old">(
    on === null ? null : () => bridge.getChampionPlayers(on, 5).catch((err: unknown) => (err === "not_found" ? "old" : Promise.reject(err))),
    [championId],
    () => bridge.peek?.("getChampionPlayers", on!, 5),
  );
  const kit = useFetched<Ability[]>(championId === null ? null : () => bridge.getChampionKit(championId), [championId]);
  // Autre rôle ou autre build : la partie « build » arrive en fondu.
  const fade = useFadeOnChange<HTMLElement>(`${role}:${tier}:${max}`, ".cp-build");

  if (championId === null) {
    return (
      <main className="page champion" aria-label={t("tab.champion")}>
        <PageHead icon={<Icon name="champion" size={22} />} title={t("page.champion.title")} subtitle={t("page.champion.sub")} />
        <EmptyBox
          actions={
            <button type="button" className="seg wide" onClick={() => onNavigate("tierlist")}>
              {t("uxmeta.openTierlist")}
            </button>
          }
        >
          <p role="status">{t("champpage.none")}</p>
        </EmptyBox>
      </main>
    );
  }
  const name = championName(catalog, championId, "");
  const img = championImage(catalog, championId, "");
  const shares = load.status === "ready" ? roleShares(load.data.entries) : new Map<string, number>();
  const entry = mine.find((e) => e.role === role);
  const rivals = load.status === "ready" ? load.data.entries.filter((e) => e.role === role && !e.offMeta).sort((a, b) => b.score - a.score) : [];
  const rank = entry ? rivals.findIndex((e) => e.championId === championId) + 1 : 0;
  // « Importer » envoie le build de la sélection : proposé seulement si c'est celui de la page.
  // Un build gardé ne s'importe pas tant que le serveur n'a pas répondu.
  const imported = state?.selection?.championId === championId && !(state.statsCached && state.loading) ? state.stats : null;
  const samePage =
    !!imported && imported.championId === championId && imported.role === role && bracket === null && !imported.versus && !state?.buildChoice.runes && !state?.buildChoice.core;
  // La commande part sans attendre le client League : son refus arrive par l'état.
  const result = samePage ? state?.lastImport?.result : undefined;
  const refusals = result ? (["runes", "spells", "items"] as const).filter((part) => result[part] === "error") : [];
  const reasons = [
    result?.runesError && t("runes.why", { reason: result.runesError }),
    result?.spellsError && t("runes.whySpells", { reason: result.spellsError }),
    result?.itemsError && t("runes.whyItems", { reason: result.itemsError }),
  ].filter(Boolean);
  const importBuild = () => {
    setImportFailed(null);
    bridge.importNow().catch((err: unknown) => {
      console.error("import_now", err);
      setImportFailed(championId);
    });
  };
  // Build du serveur ; à défaut, celui de la sélection en cours pour ce champion.
  const build = stats ?? (state?.stats?.championId === championId ? state.stats : null);
  const opponents = duels?.matchups ?? [];
  const stepOf = (step: Parameters<typeof stepNote>[0]) => (duels ? stepNote(step, isAllRanks(duels)) : null);
  const needle = query.trim().toLocaleLowerCase(LOCALE);
  const chosen = versus?.champion === championId ? opponents.find((m) => m.opponentId === versus.id) : undefined;
  const band: [string, string][] = [
    [t("champpage.rank"), rank > 0 ? `${rank}/${rivals.length}` : "\u2014"],
    [t("champpage.winRate"), entry ? pct(entry.winRate) : "\u2014"],
    [t("champpage.pickRate"), entry ? pct(entry.pickRate) : "\u2014"],
    [t("champpage.banRate"), entry ? pct(entry.banRate) : "\u2014"],
    [t("champpage.sample"), entry ? count(entry.games) : "\u2014"],
  ];

  const aram = aramFor === championId;

  return (
    <main ref={fade} className="page champion" aria-label={name}>
      <PageHead icon={<Icon name="champion" size={22} />} title={name} subtitle={t(aram ? "modes.champion.sub" : "page.champion.sub")}>
        <span className="tl-tabs">
          <button type="button" aria-pressed="true">
            {t("champpage.tabBuild")}
          </button>
          <button type="button" onClick={() => onNavigate(fromSelection ? "selection" : "tierlist")}>
            {t(fromSelection ? "champpage.backSelection" : "champpage.back")}
          </button>
        </span>
      </PageHead>

      <div className="cp-id">
        {img ? <img className="cp-portrait" src={img} alt="" width="50" height="50" /> : <span className="cp-portrait tl-noimg" aria-hidden="true" />}
        <h2>
          <em>{name}</em> {t(aram ? "modes.champion.heading" : "champpage.heading")}
        </h2>
        <div className="cp-kit">
          {(kit ?? []).map((a) => (
            <button key={a.key} type="button" aria-label={`${a.key} : ${a.name}`} onMouseEnter={() => setHovered(a)} onMouseLeave={() => setHovered(null)} onFocus={() => setHovered(a)} onBlur={() => setHovered(null)}>
              <img src={a.image} alt="" width="25" height="25" />
              <span aria-hidden="true">{a.key}</span>
            </button>
          ))}
        </div>
        <p className="cp-desc">{hovered && kit?.some((a) => a.key === hovered.key) ? hovered.description : t(aram ? "modes.champion.intro" : "champpage.intro", { name })}</p>
      </div>

      <div className="head-tabs cp-queue" role="group" aria-label={t("modes.queue")}>
        <Glider />
        <button type="button" aria-pressed={!aram} onClick={() => onAramFor?.(null)}>
          {t("tierlist.tab.ranked")}
        </button>
        <button type="button" aria-pressed={aram} onClick={() => onAramFor?.(championId)}>
          {t("tierlist.tab.aram")}
        </button>
      </div>

      {aram ? (
        <ModeStats championId={championId} catalog={catalog} />
      ) : load.status === "loading" ? (
        <ChampionSkeleton label={t("champpage.loading")} />
      ) : load.status === "failed" ? (
        <EmptyBox>
          <p role="alert">{load.err === "unreachable" ? t("champpage.unreachable") : profileErrorText(load.err)}</p>
          <button type="button" className="seg" onClick={retry}>
            {t("common.retry")}
          </button>
        </EmptyBox>
      ) : mine.length === 0 ? (
        <EmptyBox>
          <p role="status">{t("champpage.noData")}</p>
        </EmptyBox>
      ) : (
        <>
          <div className="cp-filters">
            <div className="cp-roles" role="group" aria-label={t("champpage.role")}>
              {ROLE_BUTTONS.map(({ role: r }) => {
                const share = shares.get(`${championId}:${r}`);
                const played = mine.some((e) => e.role === r);
                return (
                  <button key={r} type="button" aria-pressed={role === r} disabled={!played} {...tip(ROLE_LABEL[r])} onClick={() => setPicked({ champion: championId, role: r })}>
                    <RoleIcon role={r} />
                    <span className="sr-only">{ROLE_LABEL[r]}</span>
                    <small>{played && share !== undefined ? pct(share) : "\u2014"}</small>
                  </button>
                );
              })}
            </div>
            <div className="tl-select">
              <Select<Bracket | ""> label={t("tierlist.bracket")} value={tier ?? ""} onChange={(v) => v && setBracket(v)} options={RANK_OPTIONS} />
            </div>
            <span className="cp-patch">{t("champpage.patchChip", { patch: load.data.patch })}</span>
            <button ref={versusButton} type="button" className="cp-versus" aria-label={t("champpage.pickOpponent")} aria-expanded={finder} onClick={() => setFinder(!finder)}>
              {chosen && championImage(catalog, chosen.opponentId, "") && <img src={championImage(catalog, chosen.opponentId, "")!} alt="" />}
              {t("champpage.opponent")}
            </button>
            {panel.shown && (
              <div ref={finderBox} className={panel.closing ? "cp-finder ui-closing" : "cp-finder"} {...leaving(panel.closing)} role="dialog" aria-label={t("champpage.opponents")}>
                <input ref={finderInput} type="search" aria-label={t("champpage.findOpponent")} placeholder={t("champpage.findOpponent")} value={query} onChange={(e) => setQuery(e.target.value)} />
                <ul>
                  {opponents
                    .filter((m) => championName(catalog, m.opponentId, "").toLocaleLowerCase(LOCALE).includes(needle))
                    .map((m) => (
                      <li key={m.opponentId}>
                        <button
                          type="button"
                          onClick={() => {
                            setVersus({ champion: championId, id: m.opponentId });
                            setFinder(false);
                            versusButton.current?.focus();
                          }}
                        >
                          <span>{championName(catalog, m.opponentId, "")}</span> <small>
                            {t("champpage.games", { n: count(m.games) })}
                            {stepOf(m.step) && ` · ${stepOf(m.step)}`}
                          </small>
                        </button>
                      </li>
                    ))}
                </ul>
                {opponents.length === 0 && <p className="muted">{duels ? tooFew(duels.games) : t("champpage.noDuels")}</p>}
              </div>
            )}
          </div>
          {chosen && (
            <p className="cp-duel" role="status" aria-label={t("champpage.chosen")}>
              {t("champpage.versus", { name: championName(catalog, chosen.opponentId, ""), winRate: pct(chosen.winRate), edge: edge(chosen.winRate), n: count(chosen.games) })}
              {stepOf(chosen.step) && ` (${stepOf(chosen.step)})`}
              <button type="button" onClick={() => setVersus(null)}>
                {t("champpage.clear")}
              </button>
            </p>
          )}

          <section aria-busy={(load.status === "ready" && load.key !== wanted) || undefined} className={`cp-band g-${entry?.grade.toLowerCase().replace("+", "plus") ?? "none"}`} aria-label={t("champpage.figures")}>
            <dl>
              <div>
                <dd>{entry ? <Grade grade={entry.grade} /> : "\u2014"}</dd>
                <dt>{t("tierlist.col.grade")}</dt>
              </div>
              {band.map(([label, value]) => (
                <div key={label}>
                  <dd>{value}</dd>
                  <dt>{label}</dt>
                </div>
              ))}
            </dl>
          </section>

          <div className="head-tabs cp-queue" role="group" aria-label={t("pro.filter")}>
            <Glider />
            <button type="button" aria-pressed={!proOnly} onClick={() => setProOnly(false)}>
              {t("pro.filterAll")}
            </button>
            <button type="button" aria-pressed={proOnly} onClick={() => setProOnly(true)}>
              {t("pro.filterPro")}
            </button>
          </div>

          {proOnly ? (
            <ProBuilds championId={championId} role={role} catalog={catalog} />
          ) : build ? (
            <>
              <BuildSection stats={build} catalog={catalog} kit={kit ?? []} slots={details?.itemSlots ?? []} onImport={samePage ? importBuild : undefined} />
              {(importFailed === championId || refusals.length > 0) && (
                <p className="page-warn" role="alert">
                  {[t("runes.importFailed"), ...reasons].join(" ")}
                </p>
              )}
            </>
          ) : (
            <section className="cp-build" aria-label={t("champpage.build")}>
              <p className="muted" role="status">
                {stats === undefined ? t("champpage.loading") : t("champpage.noBuild")}
              </p>
            </section>
          )}

          <Matchups name={name} duels={duels} synergies={allies} catalog={catalog} onChampion={onChampion} />

          {details && <Daily details={details} />}

          {(details || averages) && (
            <div className="cp-cols">
              <div>{details && <Tables details={details} catalog={catalog} />}</div>
              <div>
                {details && <ByDuration details={details} />}
                {averages && <Averages data={averages} />}
              </div>
            </div>
          )}

          {details && <SlotItems details={details} catalog={catalog} />}
          {details && <AllRunes details={details} catalog={catalog} />}

          {role !== null && <Souls data={souls} />}
          {role !== null && (
            <TopPlayers
              data={players}
              catalog={catalog}
              onOpen={(gameName, tagLine) => {
                onSearch({ gameName, tagLine });
                onNavigate("profile");
              }}
              onAll={() => onOtps?.(championId)}
            />
          )}
        </>
      )}

      {championId !== null && <Sheet championId={championId} catalog={catalog} />}

      {!aram && changes && (
        <section className="card" aria-label={t("champpage.changes", { patch: changes.patch })}>
          <h2 className="label">{t("champpage.changes", { patch: changes.patch })}</h2>
          {changes.change ? (
            <ul className="pc-entry">
              {changes.change.stats.map((s) => (
                <li key={s.stat}>
                  <span>{statLabel(s.stat)}</span>
                  <span className="mono">
                    {num.format(s.before)} {"\u2192"} {num.format(s.after)}{" "}
                    <span className={s.after > s.before ? "trend up" : "trend"} aria-hidden="true">
                      <Icon name="chevronDown" size={12} />
                    </span>
                    <span className="sr-only">{s.after > s.before ? t("patchchanges.up") : t("patchchanges.down")}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t("champpage.noChanges", { patch: changes.patch })}</p>
          )}
        </section>
      )}
    </main>
  );
}
