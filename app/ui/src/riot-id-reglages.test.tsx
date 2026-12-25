import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge, settingsPage, type FakeBridge } from "./testing";

async function save(bridge: FakeBridge, riotId: string) {
  // Comme le cœur : ce qui est enregistré est relu.
  let stored = await bridge.getSettings();
  bridge.getSettings.mockImplementation(() => Promise.resolve(stored));
  bridge.setSettings.mockImplementation((s) => {
    stored = s;
    return Promise.resolve();
  });
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="settings" />
    </BridgeContext.Provider>,
  );
  await settingsPage("Comptes");
  const field = screen.getByLabelText("Mon Riot ID");
  await userEvent.clear(field);
  await userEvent.type(field, riotId);
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer le Riot ID" }));
}

const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null });

describe("Réglages : « Mon Riot ID »", () => {
  it("lie le compte saisi et le rend actif, même avec des comptes déjà liés", async () => {
    const bridge = fakeBridge(idle());
    await save(bridge, "Autre#EUW");
    expect(bridge.addAccount).toHaveBeenCalledWith("Autre", "EUW");
    expect(bridge.setActiveAccount).toHaveBeenCalledWith("Autre", "EUW");
    expect(await screen.findByRole("button", { name: "Ouvrir le profil de Autre#EUW" })).toBeInTheDocument();
    // Changer de compte remonte l'écran : les réglages sont relus.
    expect(await screen.findByLabelText("Mon Riot ID")).toHaveValue("Autre#EUW");
  });

  it("compte introuvable : le dit, et rien n'est enregistré", async () => {
    const bridge = fakeBridge(idle());
    bridge.addAccount.mockRejectedValue("not_found");
    await save(bridge, "Perdu#EUW");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(bridge.setSettings).not.toHaveBeenCalled();
  });
});
