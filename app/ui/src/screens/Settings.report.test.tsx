import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { fakeBridge } from "../testing";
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
    const box = await screen.findByRole("switch", { name: "Envoyer automatiquement les erreurs" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ sendErrors: false }));
  });

  it("opens the report form", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Signaler un problème" }));
    expect(screen.getByRole("dialog", { name: "Signaler un problème" })).toBeInTheDocument();
  });
});
