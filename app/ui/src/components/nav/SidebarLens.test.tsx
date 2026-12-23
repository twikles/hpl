import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleState } from "../../fixtures";
import { fakeBridge } from "../../testing";

describe("Menu : mon Lens", () => {
  it("s'ouvre directement, et le profil rouvert ensuite repart de la vue d'ensemble", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }))}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir mon Lens" }));
    expect(await screen.findByRole("group", { name: "Comparaison" })).toBeInTheDocument();
    // Déjà sur le profil, onglet quitté : le menu y ramène.
    await userEvent.click(screen.getByRole("button", { name: "Lens" }));
    expect(screen.queryByRole("group", { name: "Comparaison" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir mon Lens" }));
    expect(await screen.findByRole("group", { name: "Comparaison" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Historique" }));
    await userEvent.click(screen.getByRole("button", { name: /Ouvrir le profil de/ }));
    expect(await screen.findByRole("button", { name: "Lens" })).toHaveAttribute("aria-pressed", "false");
  });
});
