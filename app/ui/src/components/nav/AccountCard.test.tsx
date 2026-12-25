import { act, render, screen, waitFor, within } from "@testing-library/react";
import { settingsPage } from "../../testing";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleState } from "../../fixtures";
import type { AccountsState } from "../../generated/AccountsState";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { activeOf, readRankCache } from "../../account";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../testing";
import { sampleProfile } from "../../fixtures";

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

/** Le profil s'ouvre par le rappel du compte, sous « Tableau de bord ». */
const openProfile = async () =>
  userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name: /^Ouvrir le profil de/ }));

describe("carte du compte", () => {
  it("montre le niveau, le Riot ID et le rang solo du compte actif", async () => {
    setup();
    const c = await screen.findByRole("button", { name: /Lavande/, expanded: false });
    expect(c).toHaveTextContent("Niveau 312");
    expect(await within(c).findByText(/Émeraude II · 64 LP/)).toBeInTheDocument();
  });

  it("ancre la liste sur la carte, au-dessus d'elle, hors du menu", async () => {
    setup();
    const toggle = await card();
    toggle.getBoundingClientRect = () => ({ left: 12, top: 640, right: 150, bottom: 700, width: 138, height: 60, x: 12, y: 640, toJSON: () => ({}) });
    await userEvent.click(toggle);
    const list = screen.getByRole("dialog", { name: "Comptes liés" });
    expect(list.style.left).toBe("12px");
    expect(list.style.bottom).toBe(`${window.innerHeight - 640 + 8}px`);
    expect(list.style.maxHeight).toBe("624px");
  });

  it("la liste signale le compte du client, bascule, et les écrans reçoivent le nouveau puuid", async () => {
    const bridge = setup();
    await userEvent.click(await card());
    const list = screen.getByRole("dialog", { name: "Comptes liés" });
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
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    expect(bridge.removeAccount).toHaveBeenCalledWith("Lavande", "EUW");
    expect(await screen.findByRole("button", { name: /Pivoine/, expanded: true })).toBeInTheDocument();
    // Sa saison n'est plus suivie par le serveur.
    expect(bridge.cancelSeasonImport.mock.calls).toEqual([["puuid-me"]]);
  });

  it("retirer le dernier compte donne l'état vide", async () => {
    setup({ accounts: [sampleAccount("Lavande")], active: { gameName: "Lavande", tagLine: "EUW" } });
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    expect(await screen.findByRole("button", { name: /Aucun compte lié/ })).toBeInTheDocument();
    expect(screen.getByText(/Ouvre League of Legends ou saisis un Riot ID/)).toBeInTheDocument();
  });

  it("Échap ferme la liste et rend le focus à la carte", async () => {
    setup();
    const c = await card();
    await userEvent.click(c);
    expect(screen.getByRole("dialog", { name: "Comptes liés" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comptes liés" })).toBeNull());
    expect(c).toHaveFocus();
  });

  it("le focus passe dans la liste à l'ouverture", async () => {
    setup();
    await userEvent.click(await card());
    expect(within(screen.getByRole("dialog", { name: "Comptes liés" })).getAllByRole("button")[0]).toHaveFocus();
  });
});

describe("Réglages dans la barre du haut", () => {
  it("s'ouvrent par la roue à droite, plus par le menu", async () => {
    setup();
    const gear = await screen.findByRole("button", { name: "Réglages" });
    expect(gear.closest("header")).not.toBeNull();
    await userEvent.click(gear);
    expect(await screen.findByRole("main", { name: "Réglages" })).toBeInTheDocument();
    expect(gear).toHaveAttribute("aria-current", "page");
  });
});

describe("Réglages après un retrait", () => {
  it("n'enregistre jamais l'ancien « Mon Riot ID » d'un compte retiré", async () => {
    const bridge = setup({ accounts: [sampleAccount("Lavande")], active: { gameName: "Lavande", tagLine: "EUW" } });
    // Le réglage hérité vaut encore Lavande#EUW tant que le compte existe.
    let stored = { ...(await bridge.getSettings()), myRiotId: "Lavande#EUW" };
    bridge.getSettings.mockImplementation(() => Promise.resolve(stored));
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Comptes");
    expect(screen.getByLabelText("Mon Riot ID")).toHaveValue("Lavande#EUW");
    // Le retrait vide le réglage côté cœur ; l'écran ouvert doit le relire.
    bridge.removeAccount.mockImplementation(() => {
      stored = { ...stored, myRiotId: "" };
      return Promise.resolve({ accounts: [], active: null });
    });
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    await waitFor(() => expect(screen.getByLabelText("Mon Riot ID")).toHaveValue(""));
    await userEvent.click(await screen.findByRole("button", { name: "Enregistrer le Riot ID" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ myRiotId: "" }));
  });
});


const lavande = { gameName: "Lavande", tagLine: "EUW" };

describe("boîte de dialogue des comptes", () => {
  it("un clic en dehors la ferme", async () => {
    setup();
    await userEvent.click(await card());
    expect(screen.getByRole("dialog", { name: "Comptes liés" })).toBeInTheDocument();
    await userEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comptes liés" })).toBeNull());
  });

  it("choisir un compte ferme la boîte et rend le focus à la carte", async () => {
    setup();
    await userEvent.click(await card());
    await userEvent.click(within(screen.getByRole("dialog", { name: "Comptes liés" })).getByRole("button", { name: "Pivoine#EUW" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comptes liés" })).toBeNull());
    expect(await screen.findByRole("button", { name: /Pivoine/, expanded: false })).toHaveFocus();
  });
});

describe("changement de compte", () => {
  it("recharge l'écran courant (remontage) et oublie l'ami cherché", async () => {
    const bridge = setup();
    await openProfile();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Mira Belle#0042{enter}");
    expect(await screen.findByText(/Profil d'un ami/)).toBeInTheDocument();
    await userEvent.click(await card());
    await userEvent.click(within(screen.getByRole("dialog", { name: "Comptes liés" })).getByRole("button", { name: "Pivoine#EUW" }));
    await screen.findByText(/sous la forme Nom#TAG\./);
    expect(screen.queryByText(/Profil d'un ami/)).toBeNull();
    expect(screen.queryByRole("heading", { name: /Mira Belle/ })).toBeNull();
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Pivoine", "EUW");
  });

  it("remonte l'écran : un formulaire en cours de saisie est relu", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Serveur", { advanced: true });
    const url = screen.getByLabelText("Adresse du serveur");
    const saved = (url as HTMLInputElement).value;
    await userEvent.clear(url);
    await userEvent.type(url, "http://brouillon:1");
    await userEvent.click(await card());
    await userEvent.click(within(screen.getByRole("dialog", { name: "Comptes liés" })).getByRole("button", { name: "Pivoine#EUW" }));
    await act(async () => {});
    // Remonté : même page des réglages, « Avancé » de nouveau replié.
    expect(screen.getByRole("heading", { level: 2, name: "Serveur" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Avancé" }));
    expect(screen.getByLabelText("Adresse du serveur")).toHaveValue(saved);
  });

  it("une réponse de profil tardive de l'ancien compte n'écrase pas la carte", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), undefined, { accounts: two });
    const pending: Record<string, ((p: PlayerProfile) => void)[]> = {};
    bridge.getProfile.mockImplementation((g: string) => new Promise<PlayerProfile>((r) => (pending[g] = [...(pending[g] ?? []), r])));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await card());
    await userEvent.click(within(screen.getByRole("dialog", { name: "Comptes liés" })).getByRole("button", { name: "Pivoine#EUW" }));
    await waitFor(() => expect(pending["Pivoine"]).toBeDefined());
    await act(async () => {
      pending["Pivoine"]?.forEach((r) => r(sampleProfile({ gameName: "Pivoine", solo: { ...sampleProfile().solo!, tier: "GOLD", division: "I", lp: 10 } })));
    });
    await act(async () => {
      pending["Lavande"]?.forEach((r) => r(sampleProfile({ solo: { ...sampleProfile().solo!, tier: "CHALLENGER", division: "I", lp: 999 } })));
    });
    const c = await screen.findByRole("button", { name: /Pivoine/, expanded: false });
    expect(c).toHaveTextContent("Or I · 10 LP");
    expect(c).not.toHaveTextContent("999");
  });

  it("une relecture lancée avant une action ne l'écrase pas", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), undefined, { accounts: two });
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await card();
    // Relecture lente déclenchée par le client (état qui change), puis bascule de l'utilisateur.
    let release: (s: AccountsState) => void = () => {};
    bridge.listAccounts.mockImplementationOnce(() => new Promise<AccountsState>((r) => (release = r)));
    act(() => bridge.emit(sampleState({ lcu: "champ_select", phase: "idle", selection: null, stats: null })));
    await userEvent.click(await card());
    await userEvent.click(within(screen.getByRole("dialog", { name: "Comptes liés" })).getByRole("button", { name: "Pivoine#EUW" }));
    await screen.findByRole("button", { name: /Pivoine/, expanded: false });
    await act(async () => release(two));
    expect(screen.getByRole("button", { name: /Pivoine/, expanded: false })).toBeInTheDocument();
  });
});

describe("compte actif par défaut", () => {
  it("sans compte actif enregistré, prend le compte du client puis le premier", () => {
    const manual = sampleAccount("Pivoine");
    const client = sampleAccount("Lavande");
    expect(activeOf({ accounts: [manual, client], active: null }).account).toBe(client);
    expect(activeOf({ accounts: [manual], active: null }).account).toBe(manual);
    expect(activeOf({ accounts: [], active: null }).riotId).toBeNull();
    expect(activeOf(undefined).riotId).toBeUndefined();
  });
});

describe("Réglages et retrait d'un compte non actif", () => {
  it("relit « Mon Riot ID » (le cœur le vide) avant d'enregistrer", async () => {
    const bridge = setup();
    let stored = { ...(await bridge.getSettings()), myRiotId: "Pivoine#EUW" };
    bridge.getSettings.mockImplementation(() => Promise.resolve(stored));
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Comptes");
    expect(screen.getByLabelText("Mon Riot ID")).toHaveValue("Pivoine#EUW");
    bridge.removeAccount.mockImplementation(() => {
      stored = { ...stored, myRiotId: "" };
      return Promise.resolve({ accounts: [sampleAccount("Lavande")], active: lavande });
    });
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Pivoine#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer le Riot ID" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ myRiotId: "" }));
  });
});

describe("cache du rang", () => {
  it("est rangé par puuid et supprimé au retrait du compte", async () => {
    const bridge = setup();
    await userEvent.click(await card());
    await waitFor(() => expect(readRankCache(lavande, "puuid-me")).not.toBeNull());
    expect(readRankCache(lavande, "puuid-me")?.entry?.tier).toBe("EMERALD");
    expect(localStorage.getItem("hpl.rank.puuid-me")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    expect(bridge.removeAccount).toHaveBeenCalled();
    expect(localStorage.getItem("hpl.rank.puuid-me")).toBeNull();
    expect(readRankCache(lavande)).toBeNull();
  });
});
