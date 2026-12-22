import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "../../fixtures";
import { fakeBridge, type FakeBridge } from "../../testing";
import PlayerNoteBox, { NOTE_MAX } from "./PlayerNoteBox";

const stored = (text: string) => ({ text, updatedAtMs: 1 });
const bridgeOf = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

const wrap = (bridge: FakeBridge, ui: React.ReactElement) =>
  render(<BridgeContext.Provider value={bridge}>{ui}</BridgeContext.Provider>);

const box = (bridge: FakeBridge) => wrap(bridge, <PlayerNoteBox puuid="p-1" name="Ami#EUW" />);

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
  const app = async (bridge: FakeBridge, tab: string) => {
    wrap(bridge, <App />);
    await userEvent.click(await screen.findByRole("button", { name: tab }));
  };

  it("partie en cours : rappel, mais rien pour moi, un bot ou un joueur masqué", async () => {
    const bridge = bridgeOf();
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    bridge.getPlayerNote.mockImplementation((puuid) => Promise.resolve(stored(`note ${puuid}`)));
    await app(bridge, "Partie en cours");
    const blue = await screen.findByRole("region", { name: "Équipe bleue" });
    expect(await within(blue).findByText("note puuid-live0")).toBeInTheDocument();
    const asked = bridge.getPlayerNote.mock.calls.map(([p]) => p);
    // 2 = moi, 8 = bot, 9 = masqué (puuid connu, Riot ID absent).
    for (const i of ["puuid-me", "puuid-live8", "puuid-live9"]) expect(asked).not.toContain(i);
    expect(screen.queryByText("note puuid-live9")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Modifier la note/ })).toHaveLength(7);
  });

  it("écran Joueur : la note du joueur cherché est rappelée", async () => {
    const bridge = bridgeOf();
    bridge.getPlayerNote.mockResolvedValue(stored("déjà croisé"));
    await app(bridge, "Joueur");
    await userEvent.type(screen.getByRole("textbox"), "Ami#EUW{Enter}");
    expect(await screen.findByText("déjà croisé")).toBeInTheDocument();
    expect(bridge.getPlayerNote).toHaveBeenCalledWith("puuid-Ami");
  });
});
