import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "./fixtures";
import { fakeBridge, openScreen } from "./testing";

describe("En direct", () => {
  it("les parties d'un joueur ne se chargent qu'au clic, une seule fois", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("En direct");
    const red = await screen.findByRole("region", { name: "Équipe rouge" });
    const asked = () => bridge.getHistory.mock.calls.filter((c) => c[0] === "puuid-live5").length;
    expect(asked()).toBe(0);
    const button = within(red).getByRole("button", { name: "Parties récentes de Joueur5#EUW" });
    await userEvent.click(button);
    expect(await within(red).findByRole("list", { name: "Parties récentes" })).toBeInTheDocument();
    await userEvent.click(button);
    await userEvent.click(button);
    expect(asked()).toBe(1);
    // Ni profil ni parties pour un bot ou un joueur masqué.
    for (const name of ["Bot", "Joueur masqué"]) expect(within(red).getByText(name).closest("li")!.querySelector("button")).toBeNull();
  });

  it("ma partie : niveau, KDA et CS de chacun, lus sur ce PC ; rien si ce n'est pas la même partie", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    const game = sampleLiveGame();
    bridge.getLiveGame.mockResolvedValue(game);
    const board = game.participants.map((p) => ({ teamId: p.teamId, championId: p.championId, level: 9, kills: 1, deaths: 2, assists: 3, cs: 77, items: [0, 0, 0, 0, 0, 0, 0] }));
    bridge.getLiveBoard.mockResolvedValue(board);
    const view = render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("En direct");
    expect((await screen.findAllByText("77 CS")).length).toBe(10);
    expect(screen.getAllByText("5 éliminations")).toHaveLength(2);
    view.unmount();

    bridge.getLiveBoard.mockResolvedValue(board.slice(1));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("En direct");
    await screen.findByRole("region", { name: "Équipe rouge" });
    expect(screen.queryByText("77 CS")).toBeNull();
  });
});
