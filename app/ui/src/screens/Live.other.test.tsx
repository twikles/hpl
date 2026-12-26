import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleLiveGame, sampleState, sampleStats } from "../fixtures";
import type { TabProps } from "../tabs";
import { fakeBridge } from "../testing";
import Live from "./Live";

const moi = { gameName: "Moi", tagLine: "EUW" };
const autre = { gameName: "Faker", tagLine: "KR1" };

function show(friend: typeof autre | null) {
  const game = sampleLiveGame();
  const lanes = ["top", "jungle", "mid", "adc", "support"] as const;
  game.participants.forEach((p, i) => (p.role = lanes[i % 5]));
  const bridge = fakeBridge(null);
  bridge.getLiveGame.mockResolvedValue(game);
  bridge.getChampionStats.mockResolvedValue(sampleStats());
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
    expect(screen.getByRole("list", { name: "Bans de son équipe" })).toBeInTheDocument();
    // Les voies sont devinées : l'adversaire n'est jamais donné pour certain.
    expect(screen.getByText("Adversaire probable")).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent(/\b(ton|ta|tes)\b/i);
  });

  it("sur son propre compte, on tutoie", async () => {
    show(null);
    expect(await screen.findByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByText("Toi")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Bans de ton équipe" })).toBeInTheDocument();
    expect(screen.getByText("Adversaire probable")).toBeInTheDocument();
    await vi.waitFor(() => expect(document.querySelector(".lx-foe")).toHaveTextContent(/^sans doute contre/));
  });
});
