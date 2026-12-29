import type { ReactNode } from "react";
import { tip } from "../ui/Tips";
import { useFadeOnChange } from "../motion";
import Select from "../components/Select";
import { RANK_OPTIONS } from "../components/rank-options";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import ProBuilds from "../components/pro/ProBuilds";
import BuildSection from "../components/champion/BuildSection";
import { ByDuration, Daily } from "../components/champion/Curves";
import TopPlayers from "../components/champion/TopPlayers";
import Matchups from "../components/champion/Matchups";
import { AllRunes, Choices, Figures, Objects } from "../components/champion/Tables";
import EmptyBox from "../components/page/EmptyBox";
import Grade from "../components/page/Grade";
import PageHead from "../components/page/PageHead";
import Studio from "../components/studio/Studio";
import RoleIcon from "../components/tierlist/RoleIcon";
import { roleShares } from "../components/tierlist/format";
import { ChampionSkeleton } from "./Skeletons";
import type { Ability } from "../generated/Ability";
import type { Bracket } from "../generated/Bracket";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionPlayers } from "../generated/ChampionPlayers";
import type { ChampionStats } from "../generated/ChampionStats";
import type { ChampionSynergies } from "../generated/ChampionSynergies";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { RankAverages } from "../generated/RankAverages";
import type { Role } from "../generated/Role";
import type { TierListResponse } from "../generated/TierListResponse";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL, patchName } from "../format";
import { t, type TKey } from "../i18n";
import { championName, profileErrorText } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";
import { centeredOf } from "../components/home/dash/dash-data";
import { useScene } from "../scene/store";
import Pic from "../components/Pic";

type View = "build" | "pros" | "studio";
const VIEWS = [
  { id: "build", label: "champpage.tabBuild" },
  { id: "pros", label: "fiche.proBuilds" },
  { id: "studio", label: "tab.studio" },
] as const satisfies readonly { id: View; label: TKey }[];

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse; key: string };

/** `undefined` : en cours ; `null` : aucune donnée, route absente ou serveur en erreur. */
function useFetched<T>(run: (() => Promise<T>) | null, deps: readonly unknown[], peek?: () => T | undefined): T | null | undefined {
  return useAnswer(run, deps, peek)[0];
}

/** Le serveur a répondu qu'il n'a rien : ce n'est pas une panne. */
const isAbsent = (err: unknown) => err === undefined || err === "not_found";

/** Comme `useFetched`, avec la raison de l'échec quand il n'y a rien à montrer. */
function useAnswer<T>(run: (() => Promise<T>) | null, deps: readonly unknown[], peek?: () => T | undefined): [T | null | undefined, unknown] {
  const bridge = useBridge();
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
  }, [bridge, key, run === null, tick]);
  // En attendant (ou serveur injoignable) : la dernière réponse gardée.
  if (run && (current === undefined || isTransient(current.err))) {
    const kept = peek?.() ?? current?.data;
    return [kept, kept ? undefined : current?.err];
  }
  return [current?.data, current?.err];
}

/** Page d'un champion : identité, filtres, chiffres, build, duels, courbes et tableaux. */
export default function Champion({ state, catalog, championId, championRole, onNavigate, onChampion, onSearch, onOtps, fromSelection }: TabProps) {
  const bridge = useBridge();
  // La fiche prend la teinte et l'image du champion ouvert.
  useScene(championId === null ? null : centeredOf(catalog, championId, ""), "wide");
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [picked, setPicked] = useState<{ champion: number; role: Role } | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [importFailed, setImportFailed] = useState<number | null>(null);
  const [view, setView] = useState<View>("build");
  const [chosen, setChosen] = useState<{ of: string; index: number } | null>(null);
  const [chosenSuite, setChosenSuite] = useState<{ of: string; index: number } | null>(null);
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

  const mine = load.status === "ready" ? load.data.entries.filter((e) => e.championId === championId).sort((a, b) => b.games - a.games) : [];
  // Une voie demandée que le champion ne joue pas ne montrerait que des tirets.
  const asked = championRole && (mine.length === 0 || mine.some((e) => e.role === championRole)) ? championRole : null;
  const role: Role | null = (picked && picked.champion === championId ? picked.role : null) ?? asked ?? mine[0]?.role ?? null;
  const on = ready && role !== null ? championId : null;
  // « Réessayer » relit tous les blocs de la fiche, pas seulement le build.
  const [round, setRound] = useState(0);
  const at = [championId, role, tier, max, round];
  const [stats, statsErr] = useAnswer<ChampionStats>(on === null ? null : () => bridge.getChampionStats(on, role!, tier, max), at, () => bridge.peek?.("getChampionStats", on!, role!, tier, max));
  const details = useFetched<ChampionDetails>(on === null ? null : () => bridge.getChampionDetails(on, role, tier, max), at, () => bridge.peek?.("getChampionDetails", on!, role, tier, max));
  const [duels, duelsErr] = useAnswer<MatchupsResponse>(on === null ? null : () => bridge.getChampionMatchups(on, role, tier, max, true), at, () => bridge.peek?.("getChampionMatchups", on!, role, tier, max, true));
  const allies = useFetched<ChampionSynergies>(on === null ? null : () => bridge.getChampionSynergies(on, role, tier, max), at, () => bridge.peek?.("getChampionSynergies", on!, role, tier, max));
  const averages = useFetched<RankAverages>(on === null ? null : () => bridge.getChampionAverages(on, role!, tier, max), at, () => bridge.peek?.("getChampionAverages", on!, role!, tier, max));
  // Tous rôles et tous rangs : la liste ne dépend que du champion.
  const players = useFetched<ChampionPlayers | "old">(
    on === null ? null : () => bridge.getChampionPlayers(on, 5).catch((err: unknown) => (err === "not_found" ? "old" : Promise.reject(err))),
    [championId, round],
    () => bridge.peek?.("getChampionPlayers", on!, 5),
  );
  const kit = useFetched<Ability[]>(championId === null ? null : () => bridge.getChampionKit(championId), [championId]);
  // Autre rôle ou autre build : la partie « build » arrive en fondu.
  const fade = useFadeOnChange<HTMLElement>(`${role}:${tier}:${max}`, ".cp-build");

  if (championId === null) {
    return (
      <main className="page champion" aria-label={t("tab.champion")}>
        <PageHead title={t("page.champion.title")} />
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
  const shares = load.status === "ready" ? roleShares(load.data.entries) : new Map<string, number>();
  const entry = mine.find((e) => e.role === role);
  const rivals = load.status === "ready" ? load.data.entries.filter((e) => e.role === role && !e.offMeta).sort((a, b) => b.score - a.score) : [];
  const rank = entry ? rivals.findIndex((e) => e.championId === championId) + 1 : 0;
  // « Importer » envoie le build de la sélection : proposé seulement si c'est celui de la page.
  // Un build gardé ne s'importe pas tant que le serveur n'a pas répondu.
  const imported = state?.selection?.championId === championId && !(state.statsCached && state.loading) ? state.stats : null;
  const samePage =
    !!imported && imported.championId === championId && imported.role === (stats?.role ?? role) && (!stats || (imported.bracket === stats.bracket && (imported.bracketMax ?? null) === (stats.bracketMax ?? null))) && !imported.versus;
  // Le build choisi vaut pour ce champion, cette voie et ce rang ; sinon celui de la sélection.
  const page = `${championId}:${role}:${tier}:${max}`;
  const buildAt = chosen?.of === page ? chosen.index : samePage ? (state?.buildChoice.runes ?? 0) : 0;
  // Les objets se choisissent à part des runes : 0, ceux du build.
  const suiteAt = chosenSuite?.of === page ? chosenSuite.index : samePage ? (state?.buildChoice.core ?? 0) : 0;
  // En sélection, choisir suffit : l'overlay montre ce build, sans rien écrire dans le client.
  const choose = (runes: number, core: number) => {
    bridge.chooseBuild(runes, core).catch((err: unknown) => console.error("choose_build", err));
  };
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
    const same = state?.buildChoice.runes === buildAt && state.buildChoice.core === suiteAt && state.buildChoice.page === 0;
    (same ? Promise.resolve() : bridge.chooseBuild(buildAt, suiteAt)).then(() => bridge.importNow()).catch((err: unknown) => {
      console.error("import_now", err);
      setImportFailed(championId);
    });
  };
  // Build du serveur ; à défaut, celui de la sélection en cours pour ce champion.
  const build = stats ?? (state?.stats?.championId === championId ? state.stats : null);
  // Chiffre et son unité, plus petite, avec l'espace de la langue.
  const rate = (v: number) => {
    const text = pct(v);
    const digits = text.search(/[^\d.,]/);
    return (
      <>
        {text.slice(0, digits)}
        <small>{text.slice(digits)}</small>
      </>
    );
  };
  const band: [string, ReactNode][] = [
    [
      t("fiche.rank"),
      rank > 0 ? (
        <>
          {rank}
          <small> / {rivals.length}</small>
        </>
      ) : (
        "\u2014"
      ),
    ],
    [t("fiche.winRate"), entry ? rate(entry.winRate) : "\u2014"],
    [t("fiche.pickRate"), entry ? rate(entry.pickRate) : "\u2014"],
    [t("fiche.banRate"), entry ? rate(entry.banRate) : "\u2014"],
    [t("fiche.games"), entry ? count(entry.games) : "\u2014"],
  ];


  return (
    <main ref={fade} className="page champion fiche" aria-label={name}>
      <PageHead title={t("champpage.tabBuild")}>
        {/* Venu d'une sélection en cours : un clic pour y retourner avant la fin du compte à rebours. */}
        {fromSelection && (
          <button type="button" className="fx-back" onClick={() => onNavigate("selection")}>
            {t("champpage.backSelection")}
          </button>
        )}
        <span className="pills" role="group" aria-label={t("fiche.tabs")}>
          {VIEWS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
              {t(label)}
            </button>
          ))}
        </span>
      </PageHead>

      <div className="fx">
      <div className="cp-id">
        <div>
          <h2>
            <em>{name}</em>
          </h2>
          <div className="cp-kit">
            {(kit ?? []).map((a) => (
              <button key={a.key} type="button" aria-label={`${a.key} : ${a.name}`} {...tip(`${a.name} \u00b7 ${a.description}`)}>
                <Pic src={a.image} />
                <span aria-hidden="true">{a.key}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {view === "studio" ? (
        <Studio
          state={state}
          catalog={catalog}
          championId={championId}
          onChampion={(id, lane) => {
            setView("build");
            onChampion(id, lane);
          }}
        />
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
              {ROLE_BUTTONS.filter(({ role: r }) => mine.some((e) => e.role === r)).map(({ role: r }) => {
              // La même part que la tier list.
              const share = mine.find((e) => e.role === r)?.laneShare ?? shares.get(`${championId}:${r}`);
              return (
                <button key={r} type="button" aria-pressed={role === r} {...tip(ROLE_LABEL[r])} onClick={() => setPicked({ champion: championId, role: r })}>
                  <RoleIcon role={r} />
                  <span className="sr-only">{ROLE_LABEL[r]}</span>
                  {share !== undefined && <small>{pct(share)}</small>}
                </button>
              );
            })}
          </div>
            <div className="tl-select">
              <Select<Bracket | ""> label={t("tierlist.bracket")} value={tier ?? ""} onChange={(v) => v && setBracket(v)} options={RANK_OPTIONS} />
            </div>
            <span className="cp-patch">{t("champpage.patchChip", { patch: patchName(load.data.patch) })}</span>
          </div>

          <section aria-busy={(load.status === "ready" && load.key !== wanted) || undefined} className={`cp-band g-${entry?.grade.toLowerCase().replace("+", "plus") ?? "none"}`} aria-label={t("champpage.figures")}>
            <dl>
              <div>
                <dd>{entry ? <Grade grade={entry.grade} /> : "\u2014"}</dd>
                <dt>{t("fiche.grade")}</dt>
              </div>
              {band.map(([label, value]) => (
                <div key={label}>
                  <dd>{value}</dd>
                  <dt>{label}</dt>
                </div>
              ))}
            </dl>
          </section>

          {view === "pros" ? (
            <ProBuilds championId={championId} role={role} catalog={catalog} />
          ) : (
            <>
              {build ? (
                <>
                  {/* Voie trop rare : le serveur donne le build de la voie habituelle. */}
                  {build.role !== role && <p className="usual-lane">{t("path.usual", { role: ROLE_LABEL[build.role] })}</p>}
                  <BuildSection stats={build} catalog={catalog} kit={kit ?? []} details={build.role === role ? (details ?? null) : null} picked={buildAt} onPick={(index) => {
                    setChosen({ of: page, index });
                    // Un autre build de runes repart sur ses propres objets.
                    setChosenSuite({ of: page, index: 0 });
                    if (samePage) choose(index, 0);
                  }} suite={suiteAt} onPickSuite={samePage ? (index) => {
                    setChosenSuite({ of: page, index });
                    choose(buildAt, index);
                  } : undefined} onImport={samePage ? importBuild : undefined} />
                  {(importFailed === championId || refusals.length > 0) && (
                    <p className="page-warn" role="alert">
                      {[t("runes.importFailed"), ...reasons].join(" ")}
                    </p>
                  )}
                </>
              ) : !isAbsent(statsErr) ? (
                <section className="cp-build" aria-label={t("champpage.build")}>
                  <EmptyBox>
                    <p role="alert">{statsErr === "unreachable" ? t("champpage.unreachable") : profileErrorText(statsErr)}</p>
                    <button type="button" className="seg" onClick={() => setRound((n) => n + 1)}>
                      {t("common.retry")}
                    </button>
                  </EmptyBox>
                </section>
              ) : (
                <section className="cp-build" aria-label={t("champpage.build")}>
                  <p className="muted" role="status">
                    {stats === undefined ? t("champpage.loading") : t("champpage.noBuild")}
                  </p>
                </section>
              )}

              <Matchups duels={duels} failed={!isAbsent(duelsErr)} synergies={allies} catalog={catalog} onChampion={onChampion} />

              {details && <Daily details={details} />}

              <div className="fx-cols">
                <div>
                  {details && <Choices details={details} catalog={catalog} kit={kit ?? []} />}
                  {details && <Objects details={details} catalog={catalog} />}
                  {details && <AllRunes details={details} catalog={catalog} />}
                </div>
                <aside>
                  {role !== null && (
                    <TopPlayers
                      data={players}
                      onOpen={(gameName, tagLine) => {
                        onSearch({ gameName, tagLine });
                        onNavigate("profile");
                      }}
                      onAll={() => onOtps?.(championId)}
                    />
                  )}
                  {details && <ByDuration details={details} />}
                  <Figures details={details} averages={averages} />
                </aside>
              </div>
            </>
          )}
        </>
      )}
      </div>
    </main>
  );
}
