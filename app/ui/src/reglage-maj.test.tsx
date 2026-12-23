import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "./bridge";
import { sampleSettings, sampleState } from "./fixtures";
import Settings from "./screens/Settings";
import { fakeBridge } from "./testing";

describe("réglage des mises à jour", () => {
  it("automatique par défaut, « me demander » au choix", async () => {
    const bridge = fakeBridge(sampleState(), sampleSettings());
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings state={sampleState()} />
      </BridgeContext.Provider>,
    );
    await userEvent.type(await screen.findByRole("searchbox"), "mises à jour");
    await userEvent.click(await screen.findByRole("combobox", { name: "Installation des mises à jour" }));
    await userEvent.click(screen.getByRole("option", { name: "Me demander" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ updateMode: "ask" }));
  });
});
