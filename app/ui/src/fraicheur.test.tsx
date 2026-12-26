import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleProfile, sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

const idle = (over = {}) => sampleState({ lcu: "connected", phase: "idle", queueId: null, selection: null, stats: null, ...over });
const rank = () => [...document.querySelectorAll(".hm-rank strong b, .acc-rank")].map((e) => e.textContent);
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("après une partie", () => {
  afterEach(() => vi.useRealTimers());

  it("le rang est relu à la fin, puis une fois encore quand Riot a publié", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = fakeBridge(idle());
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await screen.findByText("64 LP");
    const answer = (lp: number) => {
      const base = sampleProfile();
      bridge.getProfile.mockResolvedValue({ ...base, solo: { ...base.solo!, lp } });
    };
    answer(64);
    act(() => bridge.emit(idle({ phase: "inProgress" })));
    answer(80);
    act(() => bridge.emit(idle({ phase: "lobby" })));
    await tick(500);
    expect(rank()).toEqual([expect.stringContaining("80 LP"), "80 LP"]);
    answer(99);
    await tick(130_000);
    expect(rank()).toEqual([expect.stringContaining("99 LP"), "99 LP"]);
  });
});
