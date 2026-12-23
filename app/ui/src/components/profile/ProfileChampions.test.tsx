import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory } from "../../fixtures";
import { fakeBridge } from "../../testing";
import ProfileChampions from "./ProfileChampions";

const matches = sampleHistory(0, ME_PUUID).matches;
const mine = matches.filter((m) => !m.remake).map((m) => m.participants.find((p) => p.puuid === ME_PUUID)!);

function show() {
  const onOpen = vi.fn();
  const bridge = fakeBridge(null);
  bridge.getSeasonStats.mockRejectedValue("not_found");
  render(
    <BridgeContext.Provider value={bridge}>
      <ProfileChampions puuid={ME_PUUID} matches={matches} scores={[]} seasonQueue={null} seasonAllowed={false} catalog={sampleCatalog()} onOpen={onOpen} />
    </BridgeContext.Provider>,
  );
  return { onOpen };
}

describe("ligne de champion dépliable (J4-04)", () => {
  it("se déplie et se replie au clavier, avec le nombre de parties écrit", async () => {
    show();
    const toggle = screen.getAllByRole("button", { expanded: false })[0]!;
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    const champion = mine.filter((p) => toggle.textContent!.includes(p.championName));
    const n = champion.length;
    expect(panel).toHaveTextContent(`${n} ${n > 1 ? "parties chargées" : "partie chargée"}`);
    expect(within(panel).getAllByRole("listitem")).toHaveLength(n);
    await userEvent.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");
  });

  it("chaque partie dit son résultat en toutes lettres et s'ouvre", async () => {
    const { onOpen } = show();
    await userEvent.click(screen.getAllByRole("button", { expanded: false })[0]!);
    const game = within(screen.getByRole("list", { name: /Parties chargées/ })).getAllByRole("button")[0]!;
    expect(game).toHaveTextContent(/Victoire|Défaite/);
    await userEvent.click(game);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ matchId: expect.any(String) }));
  });
});
