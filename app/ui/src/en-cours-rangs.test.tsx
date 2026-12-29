import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "./fixtures";
import { fakeBridge, openScreen } from "./testing";

describe("En cours : rang et maîtrise", () => {
  it("rang, victoires et points par joueur ; rien sur un masqué ni un bot", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("En cours");
    const mine = await screen.findByRole("region", { name: "Ton équipe" });
    expect((await within(mine).findAllByText(/Émeraude II · \d+ LP/)).length).toBeGreaterThan(0);
    expect(within(mine).getAllByText(/sur 90/).length).toBeGreaterThan(0);
    const red = screen.getByRole("region", { name: "Équipe adverse" });
    for (const name of ["Bot", "Joueur masqué"]) expect(within(red).getByText(name).closest("li")!.querySelector(".lv-stats")).toBeNull();
  });
});

describe("En cours : sorts et runes", () => {
  it("quatre icônes au plus, rune principale et second arbre lus aussi en texte", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    const game = sampleLiveGame();
    Object.assign(game.participants[0]!, { keystoneId: 8112, subStyle: 8000 });
    bridge.getLiveGame.mockResolvedValue(game);
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await openScreen("En cours");
    const mine = await screen.findByRole("region", { name: "Ton équipe" });
    expect(mine.querySelectorAll(".lv-kit")).toHaveLength(5);
    expect(mine.querySelector(".live-runes")).not.toBeNull();
  });
});
