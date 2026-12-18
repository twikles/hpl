import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import BuildPanel from "../components/BuildPanel";
import ChampionPanel from "../components/ChampionPanel";
import RunesPanel from "../components/RunesPanel";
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

  if (!state || state.lcu === "disconnected") {
    return (
      <main className="empty">
        <div className="empty-inner">
          <span className="pulse" aria-hidden="true" />
          <p>Lance League of Legends : HPL se connecte tout seul.</p>
        </div>
      </main>
    );
  }
  if (state.lcu !== "champ_select" || !state.selection) {
    return (
      <main className="empty">
        <div className="empty-inner">
          <span className="pulse" aria-hidden="true" />
          <p>En attente d'une sélection de champion…</p>
        </div>
      </main>
    );
  }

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
    <main className="selection">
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
    </main>
  );
}
