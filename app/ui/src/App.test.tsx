import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge } from "./testing";

function renderWith(bridge: ReturnType<typeof fakeBridge>) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
}

describe("état initial", () => {
  it("fetches the current state on mount when no event has arrived yet", async () => {
    const bridge = fakeBridge(sampleState(), undefined, { replay: false });
    renderWith(bridge);
    expect(bridge.getState).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("img", { name: "Client League connecté" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
  });

  it("a state event received before getState resolves wins", async () => {
    let resolve: (s: AppState) => void = () => {};
    const bridge = fakeBridge(null, undefined, { replay: false });
    bridge.getState.mockImplementation(() => new Promise<AppState>((r) => (resolve = r)));
    renderWith(bridge);
    act(() => bridge.emit(sampleState({ lcu: "connected", selection: null, stats: null })));
    await act(async () => resolve(sampleState({ lcu: "disconnected", selection: null, stats: null })));
    expect(screen.getByRole("img", { name: "Client League connecté" })).toBeInTheDocument();
  });
});

describe("pastille du client (P0-12)", () => {
  it("shows a dot with a tooltip and no patch/bracket banner", async () => {
    renderWith(fakeBridge(sampleState({ lcu: "connected", selection: null, stats: null })));
    const dot = await screen.findByRole("img", { name: "Client League connecté" });
    expect(dot).toHaveAttribute("title", "Client League connecté");
    expect(dot.querySelector(".dot.on")).not.toBeNull();
    expect(screen.queryByText(/^patch /)).toBeNull();
    expect(screen.queryByText(/EUW ·/)).toBeNull();
  });

  it("is grey and says so when the client is not detected", async () => {
    renderWith(fakeBridge(sampleState({ lcu: "disconnected", selection: null, stats: null })));
    const dot = await screen.findByRole("img", { name: "Client League non détecté" });
    expect(dot.querySelector(".dot.on")).toBeNull();
  });

  it("before any state, the client counts as not detected", () => {
    renderWith(fakeBridge(null, undefined, { replay: false }));
    expect(screen.getByRole("img", { name: "Client League non détecté" })).toHaveAttribute("title");
  });
});
