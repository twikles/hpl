import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState, sampleTierlist, tierEntry } from "../fixtures";
import { fakeBridge } from "../testing";

beforeEach(() => localStorage.clear());

const open = async () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getTierlist.mockResolvedValue(
    sampleTierlist({
      previousPatch: null,
      entries: [
        tierEntry(103, "mid", { grade: "S+", score: 5, winRate: 0.53 }),
        tierEntry(222, "adc", { grade: "S+", score: 4, winRate: 0.52 }),
        tierEntry(64, "jungle", { grade: "A", score: 3, winRate: 0.5 }),
      ],
    }),
  );
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="tierlist" />
    </BridgeContext.Provider>,
  );
  await screen.findByRole("region", { name: "Tier S+" });
  return bridge;
};
const shelf = (g: string) => within(screen.getByRole("region", { name: `Tier ${g}` })).getAllByRole("button");

describe("tier list en cartes", () => {
  it("la bascule propose « Cartes » ou « Tableau »", async () => {
    await open();
    expect(screen.getByRole("button", { name: "Cartes" })).toHaveAttribute("aria-pressed", "true");
  });

  it("une étagère par tier qui a des champions ; champion, voie et winrate dans chaque nom", async () => {
    await open();
    expect(shelf("S+")).toHaveLength(2);
    expect(shelf("A")).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Tier D" })).toBeNull();
    expect(shelf("S+")[0]).toHaveAccessibleName(/^Ouvrir la page de Ahri, Mid, Winrate 53,0\s%$/i);
  });

  it("le champion au focus montre ses chiffres ; un clic ouvre sa page sur sa voie", async () => {
    const bridge = await open();
    const star = () => document.querySelector(".star")!;
    expect(star()).toHaveTextContent("Ahri");
    shelf("A")[0]!.focus();
    expect(await within(star() as HTMLElement).findByRole("heading", { name: "Lee Sin" })).toBeInTheDocument();
    await userEvent.click(shelf("A")[0]!);
    expect(await screen.findByRole("main", { name: "Lee Sin" })).toBeInTheDocument();
    expect(bridge.getChampionStats).toHaveBeenLastCalledWith(64, "jungle", expect.anything(), null);
  });

  it("hors-méta marqué et dit, petit échantillon atténué", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getTierlist.mockResolvedValue(
      sampleTierlist({ previousPatch: null, entries: [tierEntry(103, "mid", { grade: "S", score: 5, games: 5000 }), tierEntry(222, "mid", { grade: "S", score: 4, games: 12, offMeta: true })] }),
    );
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="tierlist" />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("region", { name: "Tier S" });
    const [ahri, jinx] = shelf("S");
    expect(ahri!.querySelector(".tl-off")).toBeNull();
    expect(ahri).not.toHaveAccessibleName(/Hors-méta/);
    expect(ahri!.closest("li")).not.toHaveClass("thin");
    expect(jinx!.querySelector(".tl-off")).not.toBeNull();
    expect(jinx).toHaveAccessibleName(/Hors-méta/);
    expect(jinx!.closest("li")).toHaveClass("thin");
    await userEvent.hover(jinx!);
    expect(await within(document.querySelector<HTMLElement>(".star")!).findByText("Hors-méta")).toBeInTheDocument();
  });

  it("le filtre de voie vaut aussi pour les étagères, sans nouvel appel", async () => {
    const bridge = await open();
    const calls = bridge.getTierlist.mock.calls.length;
    await userEvent.click(within(screen.getByRole("group", { name: "Voie" })).getByRole("button", { name: "Jungle" }));
    expect(screen.queryByRole("region", { name: "Tier S+" })).toBeNull();
    expect(shelf("A")).toHaveLength(1);
    expect(bridge.getTierlist.mock.calls.length).toBe(calls);
  });

  it("le tableau complet reste à un clic, et ce choix est gardé", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Tableau" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(localStorage.getItem("hpl.tierView")).toBe("table");
  });
});
