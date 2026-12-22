import Icon from "../components/Icon";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import BuildPanel from "../components/BuildPanel";
import ChampionPanel from "../components/ChampionPanel";
import RunesPanel from "../components/RunesPanel";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { t } from "../i18n";
import type { AppState } from "../generated/AppState";
import type { Settings } from "../generated/Settings";

export default function Selection({ state }: { state: AppState | null }) {
  const bridge = useBridge();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState(false);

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
  if (state.lcu !== "champ_select" || !state.selection) return idle(t("selection.waiting"));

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

  const onAutoImport = (autoImport: boolean) => {
    if (!settings) return;
    const next = { ...settings, autoImport };
    setSettings(next);
    bridge.setSettings(next).catch((err: unknown) => {
      console.error("set_settings", err);
      setSettings(settings);
    });
  };

  return (
    <main className="page selection">
      {head}
      <div className="sel-grid">
      <ChampionPanel
        state={state}
        selection={state.selection}
        onRole={(r) => {
          bridge.setRole(r).catch((err: unknown) => console.error("set_role", err));
        }}
      />
      <RunesPanel
        state={state}
        autoImport={settings?.autoImport ?? null}
        onAutoImport={onAutoImport}
        importing={importing}
        importFailed={importFailed}
        onImport={onImport}
      />
      <BuildPanel
        stats={state.stats}
        labels={state.labels}
        loading={state.loading}
        viewKey={`${state.selection.championId}-${state.role ?? "-"}`}
      />
      </div>
    </main>
  );
}
