import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "../../fixtures";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../testing";
import PlayerNoteBox, { NOTE_MAX } from "./PlayerNoteBox";

const stored = (text: string) => ({ text, updatedAtMs: 1 });
const bridgeOf = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

const wrap = (bridge: FakeBridge, ui: React.ReactElement) =>
  render(<BridgeContext.Provider value={bridge}>{ui}</BridgeContext.Provider>);

const box = (bridge: FakeBridge) => wrap(bridge, <PlayerNoteBox puuid="p-1" riotId={{ gameName: "Ami", tagLine: "EUW" }} />);

/** Le profil s'ouvre par le rappel du compte, sous « Tableau de bord ». */
const openProfile = async () =>
  userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name: /^Ouvrir le profil de/ }));

describe("Note sur un joueur", () => {
  it("s'ajoute au clavier, avec un champ étiqueté et borné", async () => {
    const bridge = bridgeOf();
    box(bridge);
    const add = await screen.findByRole("button", { name: "Ajouter une note sur Ami#EUW" });
    add.focus();
    await userEvent.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Note sur Ami#EUW" });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("maxlength", String(NOTE_MAX));
    await userEvent.type(field, "joue agressif");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setPlayerNote).toHaveBeenCalledWith("p-1", "joue agressif");
    expect(await screen.findByText("joue agressif")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Modifier la note sur Ami#EUW" })).toHaveFocus();
  });

  it("Échap annule sans écrire ; la note existante peut être supprimée", async () => {
    const bridge = bridgeOf();
    bridge.getPlayerNote.mockResolvedValue(stored("calme"));
    box(bridge);
    await userEvent.click(await screen.findByRole("button", { name: /Modifier la note/ }));
    await userEvent.type(screen.getByRole("textbox"), " et sympa{Escape}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(bridge.setPlayerNote).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Modifier la note/ }));
    await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(bridge.setPlayerNote).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Garder" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    expect(bridge.setPlayerNote).toHaveBeenCalledWith("p-1", "");
    expect(await screen.findByRole("button", { name: /Ajouter une note/ })).toBeInTheDocument();
  });

  it("échec d'enregistrement : message et saisie conservée", async () => {
    const bridge = bridgeOf();
    bridge.setPlayerNote.mockRejectedValue("full");
    box(bridge);
    await userEvent.click(await screen.findByRole("button", { name: /Ajouter une note/ }));
    await userEvent.type(screen.getByRole("textbox"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nombre maximal de notes atteint");
    expect(screen.getByRole("textbox")).toHaveValue("x");
    // Le bouton cliqué a été désactivé le temps de l'écriture : le clavier revient au champ.
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("pendant l'enregistrement : ni Annuler ni Échap", async () => {
    const bridge = bridgeOf();
    bridge.setPlayerNote.mockReturnValue(new Promise(() => {}));
    box(bridge);
    await userEvent.click(await screen.findByRole("button", { name: /Ajouter une note/ }));
    await userEvent.type(screen.getByRole("textbox"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    await userEvent.type(screen.getByRole("textbox"), "{Escape}");
    expect(screen.getByRole("textbox")).toHaveValue("x");
  });

  it("notes illisibles : le dire, sans faire croire qu'il n'y en a aucune", async () => {
    const bridge = bridgeOf();
    bridge.getPlayerNote.mockRejectedValue("corrupt");
    box(bridge);
    expect(await screen.findByRole("status")).toHaveTextContent("illisible");
    expect(screen.getByRole("button", { name: /Ajouter une note/ })).toBeInTheDocument();
  });

  it("lecture impossible : pas de saisie qui écraserait la note", async () => {
    const bridge = bridgeOf();
    bridge.getPlayerNote.mockRejectedValue("io");
    box(bridge);
    expect(await screen.findByText("Note indisponible.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Rappel des notes", () => {
  const app = async (bridge: FakeBridge, tab?: string) => {
    wrap(bridge, <App />);
    if (tab) await userEvent.click(await screen.findByRole("button", { name: tab }));
  };

  it("partie en cours : rappel, mais rien pour moi, un bot ou un joueur masqué", async () => {
    const bridge = bridgeOf();
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    bridge.getPlayerNote.mockImplementation((puuid) => Promise.resolve(stored(`note ${puuid}`)));
    await app(bridge, "En cours");
    const blue = await screen.findByRole("region", { name: "Équipe bleue" });
    expect(await within(blue).findByText("note puuid-live0")).toBeInTheDocument();
    const asked = bridge.getPlayerNote.mock.calls.map(([p]) => p);
    // 2 = moi, 8 = bot, 9 = masqué (puuid connu, Riot ID absent).
    for (const i of ["puuid-me", "puuid-live8", "puuid-live9"]) expect(asked).not.toContain(i);
    expect(screen.queryByText("note puuid-live9")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Modifier la note/ })).toHaveLength(7);
  });

  it("ami affiché : toujours rien sur moi ni sur mes comptes liés", async () => {
    const accounts = {
      accounts: [sampleAccount(), sampleAccount("Second", { puuid: "puuid-live0" })],
      active: { gameName: "Lavande", tagLine: "EUW" },
    };
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), undefined, {
      accounts,
    });
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    await app(bridge);
    await openProfile();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Ami#EUW{Enter}");
    await screen.findByRole("button", { name: "Ajouter une note sur Ami#EUW" });
    await userEvent.click(screen.getByRole("button", { name: "En cours" }));
    await screen.findByRole("button", { name: "Ajouter une note sur Joueur1#EUW" });
    expect(bridge.getLiveGame).toHaveBeenCalledWith("puuid-Ami");
    const asked = bridge.getPlayerNote.mock.calls.map(([p]) => p);
    expect(asked).not.toContain("puuid-me");
    expect(asked).not.toContain("puuid-live0");
  });

  it("écran Joueur : aucune note sur un compte lié", async () => {
    const bridge = bridgeOf();
    await app(bridge);
    await openProfile();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("lavande#euw{Enter}");
    await screen.findByRole("region", { name: "Joueur" });
    expect(screen.queryByRole("button", { name: /note sur/ })).not.toBeInTheDocument();
    expect(bridge.getPlayerNote).not.toHaveBeenCalled();
  });

  it("comptes liés illisibles : aucune note, puis elles reviennent à la relecture", async () => {
    const bridge = bridgeOf();
    const { accounts, active } = await bridge.listAccounts();
    bridge.listAccounts.mockRejectedValue("io");
    // Comptes illisibles : pas de rappel du compte au menu, l'écran est ouvert directement.
    wrap(bridge, <App initialTab="profile" />);
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Ami#EUW{Enter}");
    await screen.findByRole("region", { name: "Joueur" });
    expect(screen.queryByRole("button", { name: /note sur/ })).not.toBeInTheDocument();
    expect(bridge.getPlayerNote).not.toHaveBeenCalled();
    // Le client League se ferme : la liste est relue (le compte retrouvé vide la recherche).
    bridge.listAccounts.mockResolvedValue({ accounts, active });
    act(() => bridge.emit(sampleState({ lcu: "disconnected", phase: "idle", selection: null, stats: null })));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Joueur" })).not.toBeInTheDocument());
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Ami#EUW{Enter}");
    expect(await screen.findByRole("button", { name: "Ajouter une note sur Ami#EUW" })).toBeInTheDocument();
  });

  it("le brouillon survit à Actualiser et au changement d'onglet", async () => {
    const bridge = bridgeOf();
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    await app(bridge, "En cours");
    const field = () => screen.findByRole("textbox", { name: "Note sur Joueur1#EUW" });
    await userEvent.click(await screen.findByRole("button", { name: "Ajouter une note sur Joueur1#EUW" }));
    await userEvent.type(await field(), "brouillon");
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    expect(await field()).toHaveValue("brouillon");
    await openProfile();
    await userEvent.click(screen.getByRole("button", { name: "En cours" }));
    expect(await field()).toHaveValue("brouillon");
    expect(bridge.setPlayerNote).not.toHaveBeenCalled();
  });

  it("écran Joueur : la note du joueur cherché est rappelée", async () => {
    const bridge = bridgeOf();
    bridge.getPlayerNote.mockResolvedValue(stored("déjà croisé"));
    await app(bridge);
    await openProfile();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Ami#EUW{Enter}");
    expect(await screen.findByText("déjà croisé")).toBeInTheDocument();
    expect(bridge.getPlayerNote).toHaveBeenCalledWith("puuid-Ami");
  });
});
