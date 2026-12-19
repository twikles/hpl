import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleLp } from "../../fixtures";
import type { LpHistory } from "../../generated/LpHistory";
import { fakeBridge } from "../../testing";
import { useLp } from "./useLp";

describe("useLp", () => {
  it("ignore la réponse tardive d'un ancien puuid", async () => {
    const bridge = fakeBridge(null);
    const pending: Record<string, (h: LpHistory) => void> = {};
    bridge.getLp.mockImplementation((puuid: string) => new Promise<LpHistory>((r) => (pending[puuid] = r)));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>
    );
    const { result, rerender } = renderHook(({ puuid }) => useLp(puuid), { wrapper, initialProps: { puuid: "p-old" } });
    rerender({ puuid: "p-new" });
    await act(async () => pending["p-new"]!({ puuid: "p-new", points: sampleLp("p-new").points.slice(0, 2) }));
    await act(async () => pending["p-old"]!({ puuid: "p-old", points: sampleLp("p-old").points }));
    expect(result.current).toMatchObject({ puuid: "p-new" });
    expect(result.current && "points" in result.current ? result.current.points : []).toHaveLength(2);
  });

  it("ne rend rien pour un autre puuid que celui demandé", async () => {
    const bridge = fakeBridge(null);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>
    );
    const { result, rerender } = renderHook(({ puuid }) => useLp(puuid), { wrapper, initialProps: { puuid: "a" } });
    await act(async () => {});
    expect(result.current).toMatchObject({ puuid: "a" });
    bridge.getLp.mockImplementation(() => new Promise(() => {}));
    rerender({ puuid: "b" });
    expect(result.current).toBeNull();
  });
});
