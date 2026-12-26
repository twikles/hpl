import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

describe("Sélection : demande refusée", () => {
  it("est dite à l'écran", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.setRole.mockRejectedValue("failed");
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("heading", { name: "Ahri" });
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Jungle" }));
    expect(await screen.findByText("La demande a échoué, réessaie.")).toBeInTheDocument();
  });
});
