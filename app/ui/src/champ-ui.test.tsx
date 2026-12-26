// Page champion en colonnes, arbres de runes, icônes de sorts, winrates neutres.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import BuildSection from "./components/champion/BuildSection";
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
    const pills = document.querySelectorAll(".bcards b");
    expect(pills).toHaveLength(2);
    for (const pill of pills) expect(pill.className).toBe("thin");
  });

  it("celle de la page champion non plus", () => {
    const { rerender } = render(<BuildSection stats={few()} catalog={catalog} />);
    expect(document.querySelector(".bcard b")).toHaveClass("thin");
    rerender(<BuildSection stats={{ ...sampleStats(), coreBaseline: 0.4 }} catalog={catalog} />);
    expect(document.querySelector(".bcard b")).toHaveClass("up");
  });
});

describe("sélection, runes et compétences", () => {
  it("arbres et icônes de sorts là aussi", async () => {
    await selection();
    await buildTab("Runes");
    expect(document.querySelectorAll(".sx-tree .tree-row")).toHaveLength(2);
    expect(await screen.findByText("Fragments")).toBeInTheDocument();
  });
});
