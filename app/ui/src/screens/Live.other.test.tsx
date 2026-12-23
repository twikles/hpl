import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleLiveDetails, sampleLiveGame, sampleState } from "../fixtures";
import type { LiveTag } from "../generated/LiveTag";
import type { TagKind } from "../generated/TagKind";
import type { TabProps } from "../tabs";
import { fakeBridge } from "../testing";
import Live from "./Live";

const moi = { gameName: "Moi", tagLine: "EUW" };
const autre = { gameName: "Faker", tagLine: "KR1" };
const tag = (kind: TagKind): LiveTag => ({ kind, value: 5, games: 8 });

function show(friend: typeof autre | null) {
  const game = sampleLiveGame();
  const bridge = fakeBridge(null);
  bridge.getLiveGame.mockResolvedValue(game);
  bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
  const others = game.participants.filter((p) => p.puuid !== "puuid-me" && p.puuid && p.riotId && !p.bot);
  const read = (puuid: string, kind: TagKind) => ({ puuid, tags: [tag(kind)], form: [], wins: 0, games: 0 });
  bridge.getLiveTags.mockResolvedValue({
    gameId: game.gameId,
    partial: false,
    players: [read("puuid-me", "tourist"), read(others[0]!.puuid, "revenge"), read(others[1]!.puuid, "old_friend")],
  });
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
  return game.participants.find((p) => p.puuid === "puuid-me")!.riotId!.gameName;
}

describe("Partie en cours d'un joueur recherché", () => {
  it("ne tutoie pas : son nom, son équipe, étiquettes à la troisième personne", async () => {
    const name = show(autre);
    const side = await screen.findByRole("region", { name: "Son équipe" });
    expect(await screen.findByText("Découvre ce champion.")).toBeInTheDocument();
    expect(within(side).getAllByRole("button", { name: new RegExp(`${name}#`) })[0]).toHaveTextContent(name);
    expect(screen.queryByText("Toi")).not.toBeInTheDocument();
    expect(screen.getByText("Faker l'a déjà affronté et perdu.")).toBeInTheDocument();
    expect(screen.getByText("A déjà gagné avec Faker.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/contre toi|T'a |Vous avez/);
  });

  it("sur son propre compte, on tutoie toujours", async () => {
    show(null);
    expect(await screen.findByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    expect(await screen.findByText("Tu découvres ce champion.")).toBeInTheDocument();
    expect(screen.getByText("Toi")).toBeInTheDocument();
    expect(screen.getByText("T'a déjà battu.")).toBeInTheDocument();
  });

  it("la légende dit sur quelles parties portent les losanges", async () => {
    show(null);
    expect(await screen.findByText(/classée solo, 30 derniers jours/)).toBeInTheDocument();
  });
});
