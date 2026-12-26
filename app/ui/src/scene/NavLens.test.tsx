import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import { fakeBridge, openScreen, openMyProfile } from "../testing";

describe("Barre du haut : mon Lens", () => {
  it("s'ouvre directement, et le profil rouvert ensuite repart de la vue d'ensemble", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }))}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("Mon Lens");
    expect(await screen.findByRole("group", { name: "Comparaison" })).toBeInTheDocument();
    // Déjà sur le profil, onglet quitté : le menu y ramène.
    await userEvent.click(screen.getByRole("button", { name: "Lens" }));
    expect(screen.queryByRole("group", { name: "Comparaison" })).not.toBeInTheDocument();
    await openScreen("Mon Lens");
    expect(await screen.findByRole("group", { name: "Comparaison" })).toBeInTheDocument();
    await openScreen("Historique");
    await openMyProfile();
    expect(await screen.findByRole("button", { name: "Lens" })).toHaveAttribute("aria-pressed", "false");
  });
});
