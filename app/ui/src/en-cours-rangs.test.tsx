import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "./fixtures";
import { REFRESH_MS } from "./screens/Live";
import { fakeBridge } from "./testing";

afterEach(() => vi.useRealTimers());

describe("En cours", () => {
  it("garde les rangs quand une actualisation des détails échoue", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "En cours" }));
    await screen.findByText(/Émeraude II · 42 LP/);
    bridge.getLivePlayers.mockRejectedValue("rate_limited");
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_MS + 100));
    expect(screen.getByText(/Émeraude II · 42 LP/)).toBeInTheDocument();
  });
});
