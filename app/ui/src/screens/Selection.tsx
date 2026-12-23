import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import Icon from "../components/Icon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import Builds from "../components/selection/Builds";
import Counters from "../components/selection/Counters";
import ImportBar from "../components/selection/ImportBar";
import Loadout from "../components/selection/Loadout";
import Runes from "../components/selection/Runes";
import Teams from "../components/selection/Teams";
import { useDraftData } from "../components/selection/useDraftData";
import RecentChampions from "./RecentChampions";
import type { Ability } from "../generated/Ability";
import type { BuildChoice } from "../generated/BuildChoice";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionStats } from "../generated/ChampionStats";
import type { ChampionSummary } from "../generated/ChampionSummary";
import type { Settings } from "../generated/Settings";
import { t } from "../i18n";
import { useFadeOnChange } from "../motion";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";

/** Même règle que le cœur : une variante absente garde le build recommandé. */
function chosen(stats: ChampionStats, choice: BuildChoice): ChampionStats {
  return {
    ...stats,
    runes: stats.runeVariants[choice.runes - 1] ?? stats.runes,
    coreItems: stats.coreVariants[choice.core - 1] ?? stats.coreItems,
  };
}

/** Files sans voie : ARAM et variantes, URF, modes tournants, Arena. */
const LANELESS = new Set([100, 450, 720, 900, 920, 1020, 1300, 1400, 1700, 1710, 1900, 2400]);
const NO_CHAMPIONS: ChampionSummary[] = [];

const LAST_KEY = "hpl.lastSelection";

function readLast(): { id: number; name: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as { id?: unknown; name?: unknown } | null;
    return v && typeof v.id === "number" && typeof v.name === "string" ? { id: v.id, name: v.name } : null;
  } catch {
    return null;
  }
}

export default function Selection({ state, player, catalog, onNavigate, onChampion }: TabProps) {
  const bridge = useBridge();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState(false);
  const [kit, setKit] = useState<Ability[]>([]);
  const [details, setDetails] = useState<ChampionDetails | null>(null);

  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setSettings(s))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge]);

  const inSelect = state?.lcu === "champ_select";
  const draft = inSelect ? state.draft : null;
  const tier = state?.bracket ?? null;
  const max = state?.bracketMax ?? null;
  const { entries, loading, axesOf } = useDraftData(draft, tier, max);
  const champion = inSelect ? (state.selection?.championId ?? null) : null;
  // Changement de build : les runes et les objets arrivent en fondu.
  const build = `${champion}:${state?.role ?? ""}:${state?.buildChoice.runes}:${state?.buildChoice.core}`;
  const mainFade = useFadeOnChange<HTMLDivElement>(build);
  const loadoutFade = useFadeOnChange<HTMLElement>(build);
  const role = state?.role ?? state?.stats?.role ?? null;

  // Kit et détail manqués à cause d'un serveur injoignable : redemandés.
  const [kitFailed, setKitFailed] = useState(false);
  const [detailsFailed, setDetailsFailed] = useState(false);
  const [kitTick] = useRetry(kitFailed ? "transient" : kit.length > 0 ? "done" : "pending");
  const [detailsTick] = useRetry(detailsFailed ? "transient" : details !== null ? "done" : "pending");

  useEffect(() => {
    setKit([]);
    setKitFailed(false);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionKit(champion)
      .then((k) => alive && setKit(k))
      .catch((err: unknown) => {
        console.error("get_champion_kit", err);
        if (alive) setKitFailed(isTransient(err));
      });
    return () => {
      alive = false;
    };
  }, [bridge, champion, kitTick]);

  useEffect(() => {
    setDetails(null);
    setDetailsFailed(false);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionDetails(champion, role, tier, max)
      .then((d) => alive && setDetails(d))
      .catch((err: unknown) => {
        console.error("get_champion_details", err);
        if (alive) setDetailsFailed(isTransient(err));
      });
    return () => {
      alive = false;
    };
  }, [bridge, champion, role, tier, max, detailsTick]);

  const lastName = state?.labels?.championName;
  useEffect(() => {
    if (champion !== null && lastName) localStorage.setItem(LAST_KEY, JSON.stringify({ id: champion, name: lastName }));
  }, [champion, lastName]);

  const head = <PageHead icon={<Icon name="swords" size={22} />} title={t("tab.selection")} subtitle={t("page.selection.sub")} />;
  const idle = (text: string, outOfGame = true) => {
    const last = readLast();
    return (
      <main className="page selection waiting">
        {head}
        <EmptyBox pulse>
          <p>{text}</p>
          <div className="sx-shortcuts">
            {last && (
              <button type="button" className="seg" onClick={() => onChampion(last.id)}>
                {t("selection.last", { name: last.name })}
              </button>
            )}
            <button type="button" className="seg" onClick={() => onNavigate("tierlist")}>
              {t("selection.openTierlist")}
            </button>
          </div>
        </EmptyBox>
        {outOfGame && <RecentChampions champions={player.profile?.topChampions} catalog={catalog} onChampion={onChampion} />}
      </main>
    );
  };
  if (!state || state.lcu === "disconnected") return idle(t("selection.launch"));
  if (!inSelect) return idle(t("selection.waiting"));
  // Sélection ouverte mais ni équipes ni champion encore lus.
  if (!state.selection && !draft) return idle(t("selection.reading"), false);

  const onImport = () => {
    setImporting(true);
    setImportFailed(false);
    bridge
      .importNow()
      .catch((err: unknown) => {
        console.error("import_now", err);
        setImportFailed(true);
      })
      .finally(() => setImporting(false));
  };
  const save = (changes: Partial<Settings>) => {
    if (!settings) return;
    const next = { ...settings, ...changes };
    setSettings(next);
    bridge.setSettings(next).catch((err: unknown) => {
      console.error("set_settings", err);
      setSettings(settings);
    });
  };

  const stats = state.stats ? chosen(state.stats, state.buildChoice) : null;
  const selection = state.selection;
  const me = draft?.allies.find((p) => p.me);
  const lane = state.role ?? selection?.role ?? me?.role ?? state.stats?.role ?? null;
  // Sans voie (ARAM, Arena, URF…), le bloc des contres n'a pas de sens.
  const counters = draft && !(state.queueId !== null && LANELESS.has(state.queueId)) && (
    <Counters
      draft={draft}
      catalog={catalog}
      entries={entries}
      lane={lane}
      tier={tier}
      max={max}
      recent={player.profile?.topChampions ?? NO_CHAMPIONS}
      mine={selection?.locked ? selection.championId : null}
      onOpen={onChampion}
    />
  );

  return (
    <main className="page selection">
      {/* Pas de bandeau de titre ici : toute la hauteur sert à la sélection. */}
      <h1 className="sr-only">{t("tab.selection")}</h1>
      {draft && <Teams draft={draft} catalog={catalog} entries={entries} loading={loading} axesOf={axesOf} />}
      <div className="sx-grid">
        <Builds
          state={state}
          selection={selection}
          catalog={catalog}
          counters={counters}
          onRole={(r) => {
            bridge.setRole(r).catch((err: unknown) => console.error("set_role", err));
          }}
          onChoose={(runes, core) => {
            bridge.chooseBuild(runes, core).catch((err: unknown) => console.error("choose_build", err));
          }}
        />
        <div className="sx-main" ref={mainFade}>
          {selection ? (
            <>
              <ImportBar
                last={state.lastImport}
                blocked={!stats}
                autoImport={settings?.autoImport ?? null}
                onAutoImport={(autoImport) => save({ autoImport })}
                importing={importing}
                failed={importFailed}
                onImport={onImport}
              />
              {state.statsCached && (
                <p className="banner" role="status">
                  {t("draft.cached")}
                </p>
              )}
              <Runes state={state} stats={stats} catalog={catalog} kit={kit} onRetry={onImport} />
            </>
          ) : (
            <EmptyBox pulse>
              <p>{t("selection.choose")}</p>
            </EmptyBox>
          )}
        </div>
        <Loadout
          ref={loadoutFade}
          state={state}
          stats={stats}
          details={details}
          catalog={catalog}
          flashKey={settings?.flashKey ?? null}
          onSwap={() => save({ flashKey: settings?.flashKey === "D" ? "F" : "D" })}
        />
      </div>
    </main>
  );
}
