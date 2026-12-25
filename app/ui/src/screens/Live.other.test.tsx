import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleLiveDetails, sampleLiveGame, sampleState } from "../fixtures";
import type { TabProps } from "../tabs";
import { fakeBridge } from "../testing";
import Live from "./Live";

const moi = { gameName: "Moi", tagLine: "EUW" };
const autre = { gameName: "Faker", tagLine: "KR1" };

function show(friend: typeof autre | null) {
  const game = sampleLiveGame();
  const bridge = fakeBridge(null);
  bridge.getLiveGame.mockResolvedValue(game);
  bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
  const props = {
    state: sampleState({ lcu: "connected", phase: "idle", selection: null }),
    player: { me: { riotId: moi, source: "client" }, friend, status: "ready", profile: { puuid: "puuid-me" }, error: "", reload: vi.fn(), refresh: vi.fn() },
    catalog: sampleCatalog(),
    onSearch: vi.fn(),
    onNavigate: vi.fn(),
    onSettings: vi.fn(),
    onChampion: vi.fn(),
  } as unknown as TabProps;
  render(
    <BridgeContext.Provider value={bridge}>
      <Live {...props} />
    </BridgeContext.Provider>,
  );
  return { bridge, name: game.participants.find((p) => p.puuid === "puuid-me")!.riotId!.gameName };
}

describe("Partie en cours d'un joueur recherché", () => {
  it("ne tutoie pas : son nom, son équipe ; pas de champion importé demandé", async () => {
    const { bridge, name } = show(autre);
    const side = await screen.findByRole("region", { name: "Son équipe" });
    expect(within(side).getAllByRole("button", { name: new RegExp(`${name}#`) })[0]).toHaveTextContent(name);
    expect(screen.queryByText("Toi")).not.toBeInTheDocument();
    expect(bridge.getCurrentPick).not.toHaveBeenCalled();
  });

  it("sur son propre compte, on tutoie", async () => {
    show(null);
    expect(await screen.findByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByText("Toi")).toBeInTheDocument();
  });
});
