import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { fakeBridge, settingsPage } from "../testing";
import Settings from "./Settings";

function setup() {
  const bridge = fakeBridge(null);
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("Réglages : signalements", () => {
  it("lets automatic error reports be turned off", async () => {
    const bridge = setup();
    await settingsPage("Aide");
    const box = screen.getByRole("switch", { name: "Envoyer automatiquement les erreurs" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ sendErrorsOptIn: false }));
  });

  it("opens the report form", async () => {
    setup();
    await settingsPage("Aide");
    await userEvent.click(screen.getByRole("button", { name: "Signaler" }));
    expect(screen.getByRole("dialog", { name: "Signaler un problème" })).toBeInTheDocument();
  });
});
