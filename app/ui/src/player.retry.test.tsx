import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleState } from "./fixtures";
import { usePlayer } from "./player";
import { fakeBridge } from "./testing";

describe("profil refusé par le serveur", () => {
  afterEach(() => vi.useRealTimers());

  it("est redemandé tout seul, trois fois au plus", async () => {
    vi.useFakeTimers();
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    const getProfile = vi.fn().mockRejectedValue({ kind: "rate_limited" });
    bridge.getProfile = getProfile;
    const who = { gameName: "Kayle", tagLine: "1231" };
    const { result } = renderHook(() => usePlayer(bridge, who, true, null));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe("error");
    for (let i = 0; i < 6; i++) await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(getProfile).toHaveBeenCalledTimes(4);
  });
});
