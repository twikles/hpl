import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleState } from "../../fixtures";
import type { AccountsState } from "../../generated/AccountsState";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../testing";

const two: AccountsState = {
  accounts: [sampleAccount("Lavande"), sampleAccount("Pivoine")],
  active: { gameName: "Lavande", tagLine: "EUW" },
};

function setup(accounts: AccountsState = two): FakeBridge {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), undefined, { accounts });
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const card = () => screen.findByRole("button", { name: /Lavande|Pivoine|Aucun compte/, expanded: false });

beforeEach(() => localStorage.clear());

describe("carte du compte", () => {
  it("montre le niveau, le Riot ID et le rang solo du compte actif", async () => {
    setup();
    const c = await screen.findByRole("button", { name: /Lavande/ });
    expect(c).toHaveTextContent("Niveau 312");
    expect(await within(c).findByText(/Émeraude II · 64 LP/)).toBeInTheDocument();
  });

  it("la liste signale le compte du client, bascule, et les écrans reçoivent le nouveau puuid", async () => {
    const bridge = setup();
    await userEvent.click(await card());
    const list = screen.getByRole("group", { name: "Comptes liés" });
    expect(within(list).getByText("Compte du client")).toBeInTheDocument();
    await userEvent.click(within(list).getByRole("button", { name: "Pivoine#EUW" }));
    expect(bridge.setActiveAccount).toHaveBeenCalledWith("Pivoine", "EUW");
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Pivoine", "EUW");
    await userEvent.click(screen.getByRole("button", { name: "Historique" }));
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-Pivoine", 0, null);
  });

  it("ajoute un compte Nom#TAG et refuse un format invalide", async () => {
    const bridge = setup();
    await userEvent.click(await card());
    await userEvent.type(screen.getByLabelText("Ajouter un compte (Nom#TAG)"), "Mira{enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Format attendu : Nom#TAG");
    expect(bridge.addAccount).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText("Ajouter un compte (Nom#TAG)"));
    await userEvent.type(screen.getByLabelText("Ajouter un compte (Nom#TAG)"), "Mira Belle#0042{enter}");
    expect(bridge.addAccount).toHaveBeenCalledWith("Mira Belle", "0042");
    expect(await screen.findByRole("button", { name: "Mira Belle#0042", current: true })).toBeInTheDocument();
  });

  it("affiche l'erreur du serveur quand l'ajout est refusé", async () => {
    const bridge = setup();
    bridge.addAccount.mockRejectedValueOnce("not_found");
    await userEvent.click(await card());
    await userEvent.type(screen.getByLabelText("Ajouter un compte (Nom#TAG)"), "Personne#EUW{enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Aucun joueur avec ce Riot ID");
  });

  it("retirer le compte actif bascule sur un autre", async () => {
    const bridge = setup();
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    expect(bridge.removeAccount).toHaveBeenCalledWith("Lavande", "EUW");
    expect(await screen.findByRole("button", { name: /Pivoine/, expanded: true })).toBeInTheDocument();
  });

  it("retirer le dernier compte donne l'état vide", async () => {
    setup({ accounts: [sampleAccount("Lavande")], active: { gameName: "Lavande", tagLine: "EUW" } });
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    expect(await screen.findByRole("button", { name: /Aucun compte lié/ })).toBeInTheDocument();
    expect(screen.getByText(/Ouvre League of Legends ou saisis un Riot ID/)).toBeInTheDocument();
  });

  it("Échap ferme la liste et rend le focus à la carte", async () => {
    setup();
    const c = await card();
    await userEvent.click(c);
    expect(screen.getByRole("group", { name: "Comptes liés" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Comptes liés" })).toBeNull();
    expect(c).toHaveFocus();
  });

  it("le focus passe dans la liste à l'ouverture", async () => {
    setup();
    await userEvent.click(await card());
    expect(within(screen.getByRole("group", { name: "Comptes liés" })).getAllByRole("button")[0]).toHaveFocus();
  });
});

describe("Réglages après un retrait", () => {
  it("n'enregistre jamais l'ancien « Mon Riot ID » d'un compte retiré", async () => {
    const bridge = setup({ accounts: [sampleAccount("Lavande")], active: { gameName: "Lavande", tagLine: "EUW" } });
    // Le réglage hérité vaut encore Lavande#EUW tant que le compte existe.
    let stored = { ...(await bridge.getSettings()), myRiotId: "Lavande#EUW" };
    bridge.getSettings.mockImplementation(() => Promise.resolve(stored));
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    expect(await screen.findByLabelText("Mon Riot ID")).toHaveValue("Lavande#EUW");
    // Le retrait vide le réglage côté cœur ; l'écran ouvert doit le relire.
    bridge.removeAccount.mockImplementation(() => {
      stored = { ...stored, myRiotId: "" };
      return Promise.resolve({ accounts: [], active: null });
    });
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(await screen.findByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ myRiotId: "" }));
  });
});
