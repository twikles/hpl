// Page champion en colonnes, arbres de runes, icônes de sorts, winrates neutres.
import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import BuildSection from "./components/champion/BuildSection";
import Loadout from "./components/selection/Loadout";
import { sampleCatalog, sampleDraft, sampleKit, sampleSettings, sampleState, sampleStats } from "./fixtures";
import { fakeBridge, buildTab } from "./testing";

const catalog = sampleCatalog();
/** Deux builds : la liste ne se montre qu'à partir de là. */
const few = () => {
  const stats = sampleStats();
  stats.coreItems = { ...stats.coreItems, games: 20 };
  stats.runes = { ...stats.runes, games: 20 };
  stats.coreBaseline = 0.4;
  stats.builds = [0.7, 0.2].map((winRate) => ({ runes: stats.runes.value, core: stats.coreItems.value, games: 20, winRate }));
  return stats;
};

async function selection(state = sampleState({ draft: sampleDraft() })) {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getCatalog.mockResolvedValue(catalog);
  bridge.getChampionKit.mockResolvedValue(sampleKit());
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  await screen.findByRole("tablist", { name: "Détails du build" });
}

describe("winrates neutres sous 50 parties", () => {
  it("la pastille d'un build de la sélection n'est ni verte ni rouge", async () => {
    await selection(sampleState({ draft: sampleDraft(), stats: few() }));
    const pills = document.querySelectorAll(".bp-builds b");
    expect(pills).toHaveLength(2);
    for (const pill of pills) expect(pill.className).toBe("");
  });

  it("celle de la page champion non plus", () => {
    const { rerender } = render(<BuildSection stats={few()} catalog={catalog} />);
    expect(document.querySelector(".cp-pill")).toHaveClass("plain");
    rerender(<BuildSection stats={{ ...sampleStats(), coreBaseline: 0.4 }} catalog={catalog} />);
    expect(document.querySelector(".cp-pill")).not.toHaveClass("plain");
  });
});

describe("sélection, runes et compétences", () => {
  it("arbres et icônes de sorts là aussi", async () => {
    await selection();
    await buildTab("Arbre de runes");
    expect(document.querySelectorAll(".sx-tree .tree-row")).toHaveLength(2);
    expect(await screen.findByText("Fragments")).toBeInTheDocument();
    await vi.waitFor(() => expect(document.querySelectorAll(".sx-levels > div > span:first-child img")).toHaveLength(4));
  });

  it("la colonne des objets reçoit sa référence", () => {
    const ref = createRef<HTMLElement>();
    render(<Loadout state={sampleState()} stats={sampleStats()} details={null} catalog={catalog} flashKey="F" onSwap={() => {}} ref={ref} />);
    expect(ref.current).toBe(screen.getByRole("region", { name: /./ }));
  });
});
