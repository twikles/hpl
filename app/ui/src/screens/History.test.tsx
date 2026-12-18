import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleHistory, sampleState } from "../fixtures";
import { fakeBridge } from "../testing";

async function openHistory(bridge = fakeBridge(sampleState())) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Historique" }));
  return bridge;
}

const rows = () => screen.getAllByRole("button", { expanded: false }).filter((b) => b.classList.contains("match-sum"));

describe("Historique", () => {
  it("lists the last 20 games with result, KDA, CS and time", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    expect(bridge.getHistory).toHaveBeenCalledWith("puuid-me", 0);
    expect(rows()).toHaveLength(20);
    const first = rows()[0]!;
    expect(first).toHaveTextContent("Victoire");
    expect(first).toHaveTextContent("Classée solo/duo");
    expect(first).toHaveTextContent("il y a 2 h");
    expect(first).toHaveTextContent("5,67 KDA");
    expect(first).toHaveTextContent("217 CS");
    // Défaite (2e partie) et partie annulée (7e) : pas de couleur rouge, style atténué.
    expect(rows()[1]!.closest("li")).toHaveClass("loss");
    expect(rows()[6]).toHaveTextContent("Annulée");
  });

  it("expands a game to show both teams", async () => {
    await openHistory();
    await screen.findAllByText("Victoire");
    const first = rows()[0]!;
    await userEvent.click(first);
    expect(first).toHaveAttribute("aria-expanded", "true");
    const detail = document.getElementById(first.getAttribute("aria-controls")!)!;
    expect(within(detail).getByText("Équipe bleue")).toBeInTheDocument();
    expect(within(detail).getByText("Équipe rouge")).toBeInTheDocument();
    expect(within(detail).getAllByRole("row").filter((r) => r.closest("tbody"))).toHaveLength(10);
    expect(within(detail).getByText("Lavande").closest("tr")).toHaveClass("me");
    await userEvent.click(first);
    expect(first).toHaveAttribute("aria-expanded", "false");
  });

  it("« Charger plus » appends the next page until the end", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 20);
    expect(await screen.findAllByRole("listitem")).toHaveLength(28);
    expect(screen.queryByRole("button", { name: "Charger plus" })).toBeNull();
  });

  it("shows a French error with retry", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockRejectedValueOnce("rate_limited");
    await openHistory(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Riot limite les demandes");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findAllByText("Victoire")).not.toHaveLength(0);
  });

  it("a game newer than the ones shown goes on top, not at the bottom", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    const known = sampleHistory(0, "puuid-me");
    const newer = { ...known.matches[0]!, matchId: "EUW1_NEW", gameCreation: known.matches[0]!.gameCreation + 60_000 };
    bridge.getHistory.mockResolvedValueOnce({ puuid: "puuid-me", start: 20, matches: [newer], hasMore: false });
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    await screen.findAllByRole("listitem");
    await vi.waitFor(() => expect(rows()).toHaveLength(21));
    expect(rows()[0]!.closest("li")).toHaveTextContent(/Victoire/);
    expect(screen.getAllByRole("listitem")[0]).toBe(rows()[0]!.closest("li"));
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 20);
  });

  it("follows the friend searched in Profil", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.type(screen.getByLabelText("Riot ID d'un ami"), "Mira#0042{enter}");
    await screen.findByText("Mira#0042");
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-Mira", 0);
  });

  it("an empty history says so", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockResolvedValue({ ...sampleHistory(), matches: [], hasMore: false });
    await openHistory(bridge);
    expect(await screen.findByText("Aucune partie récente.")).toBeInTheDocument();
  });
});
