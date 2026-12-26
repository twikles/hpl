import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleHome, sampleState } from "../fixtures";
import type { ServerAlert } from "../generated/ServerAlert";
import { fakeBridge, settingsPage, type FakeBridge } from "../testing";

function renderHome(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
}

const home = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

describe("Accueil", () => {
  it("s'ouvre par défaut sur le tableau de bord, sans bouton ni détail du patch", async () => {
    const bridge = home();
    renderHome(bridge);
    expect(await screen.findByRole("main", { name: "Tableau de bord" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Dernières parties" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Dernières parties" }).children).toHaveLength(8);
    expect(screen.queryByRole("button", { name: "Patch et rotation" })).toBeNull();
    // Rien ne demande plus la méta ni la rotation pour l'Accueil.
    expect(bridge.getHome).not.toHaveBeenCalled();
    expect(bridge.getRotation).not.toHaveBeenCalled();
  });

  it("sans Riot ID : invite à le régler", async () => {
    const bridge = home();
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    renderHome(bridge);
    const me = await screen.findByRole("region", { name: "Moi" });
    expect(await within(me).findByText(/Ouvre League ou saisis un Riot ID/)).toBeInTheDocument();
    await userEvent.click(within(me).getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByLabelText("Mon Riot ID")).toBeInTheDocument();
  });

  it("une dernière partie ouvre l'Historique", async () => {
    renderHome(home());
    const games = await screen.findByRole("list", { name: "Dernières parties" });
    await userEvent.click(within(games).getAllByRole("button")[0]!);
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
  });
});

describe("alertes du serveur (Réglages)", () => {
  const withAlerts = (alerts: ServerAlert[]) => {
    const bridge = home();
    const base = sampleHome();
    bridge.getHome.mockResolvedValue({ ...base, crawler: { ...base.crawler, alerts } });
    renderHome(bridge);
  };

  it("une ligne par ennui, y compris inconnu d'une appli plus ancienne", async () => {
    withAlerts(["disk_low", "backup_failed", "nouveau" as ServerAlert]);
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Serveur");
    const list = await screen.findByRole("list", { name: "Alertes du serveur" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Disque du serveur presque plein",
      "Sauvegarde du serveur échouée",
      "Le serveur signale un problème",
    ]);
  });

  it("rien quand tout va bien", async () => {
    withAlerts([]);
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Serveur");
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("list", { name: "Alertes du serveur" })).toBeNull();
  });
});
