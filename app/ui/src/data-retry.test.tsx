import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import DuoTab from "./components/tierlist/DuoTab";
import App from "./App";
import Champion from "./screens/Champion";
import type { TabProps } from "./tabs";
import { useDraftData } from "./components/selection/useDraftData";
import { sampleCatalog, sampleDetails, sampleDraft, sampleDuo, sampleState, sampleStats, sampleTierlist } from "./fixtures";
import { useCatalog } from "./player";
import { fakeBridge, type FakeBridge } from "./testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const wrap =
  (bridge: FakeBridge) =>
  ({ children }: { children: ReactNode }) => <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("serveur injoignable un instant : redemandé tout seul", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("catalogue des noms et images", async () => {
    const bridge = idle();
    bridge.getCatalog.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleCatalog());
    const { result } = renderHook(() => useCatalog(bridge, true));
    await tick(0);
    expect(result.current).toBeNull();
    await tick(15_000);
    expect(result.current?.version).toBe(sampleCatalog().version);
  });

  it("onglet Duo : dit que le serveur est injoignable, puis affiche les paires", async () => {
    const bridge = idle();
    bridge.getDuo.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleDuo());
    render(<DuoTab tier="DIAMOND" max={null} patch={null} catalog={sampleCatalog()} onChampion={() => {}} />, { wrapper: wrap(bridge) });
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/injoignable/i);
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    await tick(5_000);
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("tier list de la sélection", async () => {
    const bridge = idle();
    bridge.getTierlist.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleTierlist());
    const draft = sampleDraft();
    const { result } = renderHook(() => useDraftData(draft, "DIAMOND", null), { wrapper: wrap(bridge) });
    await tick(0);
    expect(result.current.entries).toEqual([]);
    await tick(5_000);
    expect(result.current.entries.length).toBeGreaterThan(0);
  });

  const champion = (bridge: FakeBridge) => {
    const props = { state: sampleState({ selection: null, stats: null }), catalog: sampleCatalog(), championId: 103, onNavigate: () => {}, onChampion: () => {}, onMatchups: () => {}, onSettings: () => {} };
    render(<Champion {...(props as unknown as TabProps)} />, { wrapper: wrap(bridge) });
  };

  it("page champion : la page revient, avec un bouton pour ne pas attendre", async () => {
    const bridge = idle();
    bridge.getTierlist.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleTierlist());
    champion(bridge);
    await tick(0);
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    await tick(5_000);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Rôle" })).toBeInTheDocument();
  });

  it("page champion : des chiffres manqués sont redemandés", async () => {
    const bridge = idle();
    bridge.getChampionStats.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleStats());
    champion(bridge);
    await tick(0);
    expect(bridge.getChampionStats).toHaveBeenCalledTimes(1);
    await tick(5_000);
    expect(bridge.getChampionStats).toHaveBeenCalledTimes(2);
  });

  it("sélection : le détail du build et les sorts du champion sont redemandés", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getChampionDetails.mockRejectedValueOnce("unreachable").mockResolvedValue(sampleDetails());
    bridge.getChampionKit.mockRejectedValueOnce("unreachable").mockResolvedValue([]);
    render(<App initialTab="selection" />, { wrapper: wrap(bridge) });
    await tick(0);
    const before = [bridge.getChampionDetails.mock.calls.length, bridge.getChampionKit.mock.calls.length];
    await tick(5_000);
    expect(bridge.getChampionDetails.mock.calls.length).toBeGreaterThan(before[0]!);
    expect(bridge.getChampionKit.mock.calls.length).toBeGreaterThan(before[1]!);
  });
});
