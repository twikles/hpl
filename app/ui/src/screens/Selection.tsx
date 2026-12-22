import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import Icon from "../components/Icon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import Builds from "../components/selection/Builds";
import ImportBar from "../components/selection/ImportBar";
import Loadout from "../components/selection/Loadout";
import Runes from "../components/selection/Runes";
import Teams from "../components/selection/Teams";
import { useDraftData } from "../components/selection/useDraftData";
import type { Ability } from "../generated/Ability";
import type { BuildChoice } from "../generated/BuildChoice";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionStats } from "../generated/ChampionStats";
import type { Settings } from "../generated/Settings";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

/** Même règle que le cœur : une variante absente garde le build recommandé. */
function chosen(stats: ChampionStats, choice: BuildChoice): ChampionStats {
  return {
    ...stats,
    runes: stats.runeVariants[choice.runes - 1] ?? stats.runes,
    coreItems: stats.coreVariants[choice.core - 1] ?? stats.coreItems,
  };
}

export default function Selection({ state, catalog }: TabProps) {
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
  const role = state?.role ?? state?.stats?.role ?? null;

  useEffect(() => {
    setKit([]);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionKit(champion)
      .then((k) => alive && setKit(k))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge, champion]);

  useEffect(() => {
    setDetails(null);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionDetails(champion, role, tier, max)
      .then((d) => alive && setDetails(d))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge, champion, role, tier, max]);

  const head = <PageHead icon={<Icon name="swords" size={22} />} title={t("tab.selection")} subtitle={t("page.selection.sub")} />;
  const idle = (text: string) => (
    <main className="page selection">
      {head}
      <EmptyBox pulse>
        <p>{text}</p>
      </EmptyBox>
    </main>
  );
  if (!state || state.lcu === "disconnected") return idle(t("selection.launch"));
  if (!inSelect || (!state.selection && !draft)) return idle(t("selection.waiting"));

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

  return (
    <main className="page selection">
      {head}
      {draft && <Teams draft={draft} catalog={catalog} entries={entries} loading={loading} axesOf={axesOf} />}
      {!selection ? (
        <EmptyBox pulse>
          <p>{t("selection.waiting")}</p>
        </EmptyBox>
      ) : (
        <div className="sx-grid">
          <Builds
            state={state}
            selection={selection}
            catalog={catalog}
            onRole={(r) => {
              bridge.setRole(r).catch((err: unknown) => console.error("set_role", err));
            }}
            onChoose={(runes, core) => {
              bridge.chooseBuild(runes, core).catch((err: unknown) => console.error("choose_build", err));
            }}
          />
          <div className="sx-main">
            <ImportBar
              last={state.lastImport}
              blocked={!stats}
              autoImport={settings?.autoImport ?? null}
              onAutoImport={(autoImport) => save({ autoImport })}
              importing={importing}
              failed={importFailed}
              onImport={onImport}
            />
            <Runes state={state} stats={stats} catalog={catalog} kit={kit} onRetry={onImport} />
          </div>
          {stats ? (
            <Loadout
              state={state}
              stats={stats}
              details={details}
              catalog={catalog}
              flashKey={settings?.flashKey ?? null}
              onSwap={() => save({ flashKey: settings?.flashKey === "D" ? "F" : "D" })}
            />
          ) : (
            <div className="sx-loadout" aria-hidden="true">
              {state.loading && (
                <>
                  <span className="skel block" />
                  <span className="skel block" />
                  <span className="skel block" />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
