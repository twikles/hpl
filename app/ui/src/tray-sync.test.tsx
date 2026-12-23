// L'import automatique coupé dans la zone de notification ne doit pas revenir
// au premier réglage changé ensuite dans la fenêtre.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleSettings, sampleState } from "./fixtures";
import Settings from "./screens/Settings";
import { fakeBridge } from "./testing";

describe("réglage changé hors de la fenêtre", () => {
  it("est repris par l'écran Réglages avant le prochain enregistrement", async () => {
    const bridge = fakeBridge(null, { ...sampleSettings(), autoImport: true });
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings state={null} />
      </BridgeContext.Provider>,
    );
    const other = (await screen.findAllByRole("switch"))[0]!;
    await act(async () => bridge.emitAutoImport(false));
    await userEvent.click(other);
    await waitFor(() => expect(bridge.setSettings).toHaveBeenCalled());
    expect(bridge.setSettings.mock.lastCall![0].autoImport).toBe(false);
  });

  it("est repris par l'écran Sélection", async () => {
    const bridge = fakeBridge(sampleState(), { ...sampleSettings(), autoImport: true, flashKey: "D" });
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="selection" />
      </BridgeContext.Provider>,
    );
    const swap = await screen.findByRole("button", { name: "Inverser D et F" });
    await act(async () => bridge.emitAutoImport(false));
    await userEvent.click(swap);
    await waitFor(() => expect(bridge.setSettings).toHaveBeenCalled());
    expect(bridge.setSettings.mock.lastCall![0]).toMatchObject({ autoImport: false, flashKey: "F" });
  });
});
