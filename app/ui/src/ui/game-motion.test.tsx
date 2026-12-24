import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import type { GameflowPhase } from "../generated/GameflowPhase";
import { fakeBridge } from "../testing";

const at = (phase: GameflowPhase) => sampleState({ phase, selection: null, stats: null, labels: null, lcu: "connected" });
const level = () => document.documentElement.dataset.motion;

afterEach(() => vi.unstubAllGlobals());

describe("mouvement pendant une partie", () => {
  it("en pause au lancement, en partie et à la reconnexion, pas en sélection", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const bridge = fakeBridge(at("idle"));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await vi.waitFor(() => expect(level()).toBe("full"));
    const seen = (phase: GameflowPhase) => {
      act(() => bridge.emit(at(phase)));
      return level();
    };
    expect(seen("champSelect")).toBe("full");
    expect(seen({ other: "GameStart" })).toBe("paused");
    expect(seen("inProgress")).toBe("paused");
    expect(seen({ other: "Reconnect" })).toBe("paused");
    expect(seen({ other: "WaitingForStats" })).toBe("full");
    expect(seen("idle")).toBe("full");
  });
});
