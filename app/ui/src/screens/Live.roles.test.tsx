import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "../fixtures";
import type { LiveGame } from "../generated/LiveGame";
import type { Role } from "../generated/Role";
import { fakeBridge } from "../testing";

const ROLES: Role[] = ["support", "mid", "top", "adc", "jungle"];

async function open(game: LiveGame) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getLiveGame.mockResolvedValue(game);
  bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails());
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "En cours" }));
  return screen.findByRole("region", { name: "Équipe bleue" });
}

const withRoles = () => {
  const game = sampleLiveGame();
  game.participants.forEach((p, i) => (p.role = ROLES[i % 5]));
  return game;
};

describe("Partie en cours : voies probables", () => {
  it("range chaque équipe par voie et dit que c'est une supposition", async () => {
    const blue = await open(withRoles());
    const roles = within(blue)
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".live-role")?.textContent);
    expect(roles).toEqual(["Top probable", "Jungle probable", "Mid probable", "ADC probable", "Support probable"]);
    expect(screen.getByText(/Voies devinées/)).toBeInTheDocument();
  });

  it("ne montre rien quand le serveur n'en donne pas", async () => {
    const blue = await open(sampleLiveGame());
    expect(within(blue).queryByText(/probable/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Voies devinées/)).not.toBeInTheDocument();
  });
});
