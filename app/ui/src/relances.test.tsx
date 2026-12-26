import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import { useDraftData } from "./components/selection/useDraftData";
import { sampleDraft } from "./fixtures";
import { usePlayer } from "./player";
import { fakeBridge } from "./testing";

afterEach(() => vi.useRealTimers());

describe("relances automatiques", () => {
  it.each(["not_found", "unauthorized", "invalid_riot_id"])("un profil refusé (%s) n'est pas redemandé", async (kind) => {
    vi.useFakeTimers();
    const bridge = fakeBridge(null);
    bridge.getProfile.mockRejectedValue(kind);
    const who = { gameName: "Personne", tagLine: "EUW" };
    const { result } = renderHook(() => usePlayer(bridge, who, true, null));
    for (let i = 0; i < 6; i++) await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(bridge.getProfile).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("error");
  });

  it("tier list de la sélection sous limite de débit : de plus en plus espacés", async () => {
    vi.useFakeTimers();
    const bridge = fakeBridge(null);
    bridge.getTierlist.mockRejectedValue("rate_limited");
    const draft = sampleDraft({ enemies: [] });
    renderHook(() => useDraftData(draft, "DIAMOND", null), {
      wrapper: ({ children }: { children: ReactNode }) => <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>,
    });
    for (let s = 0; s < 120; s++) await act(() => vi.advanceTimersByTimeAsync(1000));
    // À 0, 5, 20, 50 et 110 s.
    expect(bridge.getTierlist.mock.calls.length).toBe(5);
  });
});
