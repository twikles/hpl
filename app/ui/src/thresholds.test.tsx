import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AllRunes } from "./components/champion/Tables";
import Grade from "./components/page/Grade";
import TierTable from "./components/tierlist/TierTable";
import { sampleCatalog, sampleDetails, sampleTierlist } from "./fixtures";
import { MIN_TONED_GAMES, toned } from "./format";

describe("Rang S+", () => {
  it("a son écusson, la lettre restant du texte", () => {
    render(<Grade grade="S+" />);
    expect(screen.getByText("S+")).toHaveClass("tl-grade", "g-splus");
  });
});

describe("Winrate sous 50 parties : ni vert ni rouge", () => {
  it("le seuil est le même partout", () => {
    expect(MIN_TONED_GAMES).toBe(50);
    expect([toned(49), toned(50)]).toEqual([false, true]);
  });

  it("tier list", () => {
    const base = sampleTierlist().entries[0]!;
    const rows = [49, 50].map((games, i) => ({
      entry: { ...base, championId: i + 1, games, winRate: 0.4, winRateDelta: -0.02 },
      rank: i + 1,
      name: `Champion ${i}`,
      roleShare: 1,
    }));
    render(<TierTable rows={rows} catalog={null} sort={{ key: "rank", dir: "asc" }} onSort={vi.fn()} hasPrevious onChampion={vi.fn()} />);
    const [few, enough] = screen.getAllByText("40,0 %");
    expect(few).not.toHaveClass("low");
    expect(enough).toHaveClass("low");
    const deltas = document.querySelectorAll(".tl-delta");
    expect([deltas[0]!.classList.contains("down"), deltas[1]!.classList.contains("down")]).toEqual([false, true]);
  });

});

describe("Page champion : toutes les runes", () => {
  it("le winrate accompagne le taux de choix, et rien pour une rune jamais prise", () => {
    render(<AllRunes details={sampleDetails()} catalog={sampleCatalog()} />);
    const grid = document.querySelector<HTMLElement>(".fx-runegrid")!;
    const rates = [...grid.querySelectorAll(".fx-pct strong")].map((c) => c.textContent!.replace(/\s/g, " "));
    expect(rates.filter((r) => r !== "\u2014")).toEqual(["53,0", "51,0"]);
    expect(within(grid).getByText("70,0")).toBeInTheDocument();
  });
});
