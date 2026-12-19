import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { ladderEntry, sampleLadder, sampleState } from "../fixtures";
import type { LadderResponse } from "../generated/LadderResponse";
import { fakeBridge, type FakeBridge } from "../testing";

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Classements/ }));
}

describe("Classements", () => {
  it("podium des 3 premiers puis tableau paginé", async () => {
    const bridge = mk();
    await open(bridge);
    const podium = await screen.findByRole("list", { name: "Podium" });
    expect(within(podium).getAllByRole("listitem")).toHaveLength(3);
    expect(bridge.getLeaderboard).toHaveBeenCalledWith("solo", null, null);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 10);
    expect(screen.getByText("Page 1 sur 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Suivant" }));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(1 + 2);
    expect(screen.getByRole("button", { name: "Suivant" })).toBeDisabled();
  });

  it("onglet Flex : nouvelle requête, retour page 1", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    await screen.findByText("Page 1 sur 2");
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("flex", null, null);
  });

  it("colonnes et filtre de voie masqués tant que le serveur ne connaît pas la voie", async () => {
    await open(mk());
    await screen.findByRole("table");
    expect(screen.queryByRole("columnheader", { name: "Voie" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Voie" })).not.toBeInTheDocument();
  });

  it("voie disponible : colonne et filtre apparaissent", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(
      sampleLadder({ roleFilterAvailable: true, entries: [ladderEntry(4, { mainRole: "mid" })] }),
    );
    await open(bridge);
    expect(await screen.findByRole("columnheader", { name: "Voie" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mid" }));
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("solo", "mid", null);
  });

  it("nom pas encore résolu : affiché sans bloquer, sans lien", async () => {
    await open(mk());
    await screen.findByRole("table");
    expect(screen.getByText("Nom en cours de résolution")).toBeInTheDocument();
  });

  it("clic sur un joueur : écran Joueur avec ce Riot ID", async () => {
    const bridge = mk();
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir le profil de Joueur1#EUW" }));
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Joueur1", "EUW");
  });

  it("classement vide : message explicite", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ podium: [], entries: [], total: 0 } as Partial<LadderResponse>));
    await open(bridge);
    expect(await screen.findByText(/pas encore chargé/)).toBeInTheDocument();
  });

  it("serveur injoignable : alerte et nouvel essai", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockRejectedValueOnce("unreachable");
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });
});
