// Page champion en colonnes, arbres de runes, icônes de sorts, winrates neutres.
import { render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import BuildSection from "./components/champion/BuildSection";
import { SlotItems, Tables } from "./components/champion/Tables";
import Loadout from "./components/selection/Loadout";
import { sampleCatalog, sampleDetails, sampleDraft, sampleKit, sampleSettings, sampleState, sampleStats } from "./fixtures";
import { fakeBridge } from "./testing";
import css from "./theme-source";

const catalog = sampleCatalog();
const rule = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector} {`)).join("\n");
const few = () => {
  const stats = sampleStats();
  stats.coreItems = { ...stats.coreItems, games: 20 };
  stats.runes = { ...stats.runes, games: 20 };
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
  await screen.findByText("Fragments");
}

describe("winrates neutres sous 50 parties", () => {
  it("la pastille d'un build de la sélection n'est ni verte ni rouge", async () => {
    await selection(sampleState({ draft: sampleDraft(), stats: few() }));
    const pill = document.querySelector(".sx-pill")!;
    expect(pill).not.toHaveClass("up");
    expect(pill).not.toHaveClass("down");
  });

  it("celle de la page champion non plus", () => {
    const { rerender } = render(<BuildSection stats={few()} catalog={catalog} />);
    expect(document.querySelector(".cp-pill")).toHaveClass("plain");
    rerender(<BuildSection stats={{ ...sampleStats(), coreBaseline: 0.4 }} catalog={catalog} />);
    expect(document.querySelector(".cp-pill")).not.toHaveClass("plain");
  });
});

describe("page champion", () => {
  it("les objets par emplacement tiennent en colonnes, avec winrate, pickrate et parties", () => {
    render(<SlotItems details={sampleDetails()} catalog={catalog} />);
    const box = screen.getByRole("region", { name: "Objets par emplacement" });
    const columns = within(box).getAllByRole("group");
    expect(columns.map((c) => c.getAttribute("aria-label"))).toEqual(["Objet 1", "Objet 2", "Objet 3"]);
    expect(within(columns[0]!).getAllByRole("listitem")[0]).toHaveTextContent(/victoires.*joué.*parties/);
    expect(rule(".cp-slots")).toContain("grid-auto-flow: column");
  });

  it("plus de tableau vertical par emplacement", () => {
    render(<Tables details={sampleDetails()} catalog={catalog} />);
    expect(screen.queryByRole("table", { name: "Objet 1" })).toBeNull();
    expect(rule(".cp-small")).toContain("grid-template-columns");
  });

  it("les cinq arbres au-dessus de chaque colonne de runes, l'arbre pris marqué", () => {
    render(<BuildSection stats={sampleStats()} catalog={catalog} />);
    const rows = document.querySelectorAll(".tree-row");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.querySelectorAll(":scope > span")).toHaveLength(catalog.runeTrees!.length);
      expect(row.querySelectorAll(":scope > span.on")).toHaveLength(1);
    }
  });

  it("l'icône du sort au début de chaque ligne de compétences", () => {
    render(<BuildSection stats={sampleStats()} catalog={catalog} kit={sampleKit()} />);
    expect(document.querySelectorAll(".skill-row > span img")).toHaveLength(4);
  });
});

describe("sélection, runes et compétences", () => {
  it("arbres et icônes de sorts là aussi", async () => {
    await selection();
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
