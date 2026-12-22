import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import type { SeasonImportState } from "../../generated/SeasonImportState";
import { fakeBridge, type FakeBridge } from "../../testing";
import { SEASON_MAX_ERRORS, SEASON_MAX_STILL, SEASON_POLL_MS, useSeasonStats } from "./useSeasonStats";

const stats = (puuid: string, state: SeasonImportState, games: number) => ({
  puuid,
  queue: null,
  import: { state, seasonStart: 0, total: 10, imported: games, pending: 10 - games, unavailable: 0, truncated: false, syncedAt: null },
  games,
  wins: 0,
  losses: games,
  kills: 0,
  deaths: 0,
  assists: 0,
  kda: 0,
  champions: [],
  roles: [],
});

const serverBridge = () => {
  const bridge = fakeBridge(null);
  bridge.requestSeasonImport.mockResolvedValue(stats("a", "listing", 0).import);
  return bridge;
};

const wrap = (bridge: FakeBridge) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
  };
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useSeasonStats", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("demande l'import puis relit jusqu'à la fin", async () => {
    const bridge = serverBridge();
    bridge.getSeasonStats
      .mockResolvedValueOnce(stats("a", "listing", 0))
      .mockResolvedValueOnce(stats("a", "importing", 4))
      .mockResolvedValue(stats("a", "complete", 10));
    const { result } = renderHook(() => useSeasonStats("a", 420), { wrapper: wrap(bridge) });
    await tick();
    expect(bridge.requestSeasonImport).toHaveBeenCalledWith("a");
    expect(bridge.getSeasonStats).toHaveBeenCalledWith("a", 420);
    expect(result.current.stats?.games).toBe(0);
    await tick(SEASON_POLL_MS);
    expect(result.current.stats?.games).toBe(4);
    await tick(SEASON_POLL_MS);
    expect(result.current.stats?.games).toBe(10);
    await tick(SEASON_POLL_MS * 5);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(3);
    expect(bridge.requestSeasonImport).toHaveBeenCalledTimes(1);
  });

  it("garde le dernier bilan si une relecture échoue, puis reprend", async () => {
    const bridge = serverBridge();
    bridge.getSeasonStats
      .mockResolvedValueOnce(stats("a", "importing", 4))
      .mockRejectedValueOnce("unreachable")
      .mockResolvedValue(stats("a", "complete", 10));
    const { result } = renderHook(() => useSeasonStats("a"), { wrapper: wrap(bridge) });
    await tick();
    await tick(SEASON_POLL_MS);
    expect(result.current.stats?.games).toBe(4);
    expect(result.current.error).toBeTruthy();
    await tick(SEASON_POLL_MS);
    expect(result.current.stats?.games).toBe(10);
    expect(result.current.error).toBe("");
  });

  it("ne rend rien pour un autre joueur et s'arrête au démontage", async () => {
    const bridge = serverBridge();
    bridge.getSeasonStats.mockImplementation((puuid: string) => Promise.resolve(stats(puuid, "importing", 1)));
    const { result, rerender, unmount } = renderHook(({ puuid }) => useSeasonStats(puuid), {
      wrapper: wrap(bridge),
      initialProps: { puuid: "a" as string | undefined },
    });
    await tick();
    rerender({ puuid: "b" });
    expect(result.current.stats).toBeNull();
    await tick();
    expect(result.current.stats?.puuid).toBe("b");
    rerender({ puuid: undefined });
    unmount();
    const calls = bridge.getSeasonStats.mock.calls.length;
    await tick(SEASON_POLL_MS * 3);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(calls);
  });

  it("n'insiste pas quand l'erreur ne passera pas toute seule", async () => {
    const bridge = serverBridge();
    bridge.requestSeasonImport.mockRejectedValue("unauthorized");
    const { result } = renderHook(() => useSeasonStats("a"), { wrapper: wrap(bridge) });
    await tick();
    await tick(SEASON_POLL_MS * 100);
    expect(bridge.requestSeasonImport).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeTruthy();
  });

  it("abandonne après quelques échecs de suite, de plus en plus espacés", async () => {
    const bridge = serverBridge();
    bridge.getSeasonStats.mockRejectedValue("unreachable");
    renderHook(() => useSeasonStats("a"), { wrapper: wrap(bridge) });
    await tick();
    await tick(SEASON_POLL_MS);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(2);
    await tick(SEASON_POLL_MS);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(2);
    await tick(SEASON_POLL_MS * 1000);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(SEASON_MAX_ERRORS);
  });

  it("s'arrête quand l'import n'avance plus", async () => {
    const bridge = serverBridge();
    bridge.getSeasonStats.mockImplementation(() => Promise.resolve(stats("a", "importing", 4)));
    renderHook(() => useSeasonStats("a"), { wrapper: wrap(bridge) });
    await tick();
    await tick(SEASON_POLL_MS * 1000);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(SEASON_MAX_STILL + 1);
  });

  it.each(["full", "throttled", "disabled"] as const)("garde le refus « %s » de la demande", async (refusal) => {
    const bridge = serverBridge();
    bridge.requestSeasonImport.mockResolvedValue(stats("a", refusal, 0).import);
    bridge.getSeasonStats.mockResolvedValue(stats("a", "not_requested", 0));
    const { result } = renderHook(() => useSeasonStats("a"), { wrapper: wrap(bridge) });
    await tick();
    await tick(SEASON_POLL_MS * 5);
    expect(result.current.stats?.import.state).toBe(refusal);
    expect(bridge.getSeasonStats).toHaveBeenCalledTimes(1);
  });
});

