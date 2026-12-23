import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import MatchRow from "../components/profile/MatchRow";
import { ME_PUUID, sampleHistory, sampleLiveDetails, sampleLiveGame, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge } from "../testing";

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const never = () => new Promise<never>(() => {});
const show = (bridge: FakeBridge) =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
const nav = async (name: string | RegExp) =>
  userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name }));
/** Le tableau de bord a lu mon profil avant qu'on change d'écran. */
const profileRead = () => screen.findByRole("list", { name: "Statistiques récentes" });
const mine = () => screen.findByRole("list", { name: "Mes champions récents" });

beforeEach(() => localStorage.clear());

describe("hors partie : mes champions récents", () => {
  it.each(["Sélection", "En cours"])("%s : un clic ouvre la page Champion, sans appel de plus", async (tab) => {
    const bridge = mk();
    show(bridge);
    await profileRead();
    const calls = bridge.getProfile.mock.calls.length;
    await nav(tab);
    const list = await mine();
    expect(list).toHaveTextContent("Ahri");
    expect(bridge.getProfile.mock.calls.length).toBe(calls);
    await userEvent.click(within(list).getByRole("button", { name: /Ahri/ }));
    expect(await screen.findByRole("main", { name: "Ahri" })).toBeInTheDocument();
  });

  it("sans champion connu : la phrase seule", async () => {
    const bridge = mk();
    bridge.getProfile.mockImplementation(never);
    show(bridge);
    await nav("Sélection");
    expect(screen.getByText("En attente d'une sélection de champion…")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Mes champions récents" })).toBeNull();
  });
});

describe("En cours", () => {
  it("Réessayer relance la lecture de la partie", async () => {
    const bridge = mk();
    bridge.getLiveGame.mockRejectedValue("unreachable");
    show(bridge);
    await nav("En cours");
    const button = await screen.findByRole("button", { name: "Réessayer" });
    const calls = bridge.getLiveGame.mock.calls.length;
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    await userEvent.click(button);
    expect(bridge.getLiveGame.mock.calls.length).toBe(calls + 1);
    expect(await screen.findByRole("region", { name: "Équipe bleue" })).toBeInTheDocument();
  });

  it("sort et champion inconnus : un libellé, jamais « # » suivi d'un numéro", async () => {
    const bridge = mk();
    const game = sampleLiveGame();
    game.participants = game.participants.map((p) => ({ ...p, championId: 9999, spell1Id: 777 }));
    bridge.getLiveGame.mockResolvedValue(game);
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
    show(bridge);
    await nav("En cours");
    const blue = await screen.findByRole("region", { name: "Équipe bleue" });
    expect(blue).toHaveTextContent("Sort inconnu");
    expect(blue).toHaveTextContent("Champion inconnu");
    expect(blue).not.toHaveTextContent(/#(777|9999)/);
  });

  it("objet inconnu d'une partie : un libellé, pas son numéro", () => {
    const match = sampleHistory(0, ME_PUUID).matches[0]!;
    match.participants = match.participants.map((p) => ({ ...p, items: [123456, 0, 0, 0, 0, 0, 0] }));
    const { container } = render(<MatchRow match={match} puuid={ME_PUUID} catalog={null} index={0} onOpen={() => {}} />);
    expect(container.querySelector('[title="Objet inconnu"]')).not.toBeNull();
    expect(container.innerHTML).not.toContain("#123456");
  });
});

describe("chargement : squelettes à la forme de la page", () => {
  it.each([
    [/Tier list/, "getTierlist", ".tl-box.skel-shape .skel-line", 10],
    ["Classements", "getLeaderboard", ".skel-shape .skel-podium > span", 3],
    ["En cours", "getLiveGame", ".live-teams.skel-shape .live-player", 10],
  ] as const)("%s", async (tab, call, selector, count) => {
    const bridge = mk();
    (bridge[call] as { mockImplementation(f: () => Promise<never>): void }).mockImplementation(never);
    const { container } = show(bridge);
    await nav(tab);
    expect(await screen.findByRole("status", { name: "" })).toBeInTheDocument();
    expect(container.querySelectorAll(selector)).toHaveLength(count);
    expect(container.querySelector(".page-empty")).toBeNull();
  });

  it("Champion : filtres et blocs", async () => {
    const bridge = mk();
    const { container } = show(bridge);
    await nav(/Tier list/);
    const ahri = (await screen.findAllByRole("button", { name: /Ahri/ }))[0]!;
    bridge.getTierlist.mockImplementation(never);
    await userEvent.click(ahri);
    await screen.findByRole("main", { name: "Ahri" });
    expect(container.querySelectorAll(".skel-shape.skel-champion > .skel")).toHaveLength(4);
  });
});
