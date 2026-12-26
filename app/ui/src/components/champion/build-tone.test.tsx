import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleDetails, sampleStats } from "../../fixtures";
import { buildTone } from "../build/tone";
import BuildSection from "./BuildSection";

describe("couleur d'un build", () => {
  it("se lit par rapport à la moyenne des parties à trois objets, pas à 50 %", () => {
    expect(buildTone(0.54, 400, 0.556)).toBe("down");
    expect(buildTone(0.47, 400, 0.45)).toBe("up");
  });

  it("reste neutre sans moyenne, à égalité ou sur un petit échantillon", () => {
    expect(buildTone(0.6, 400, undefined)).toBeNull();
    expect(buildTone(0.55, 400, 0.55)).toBeNull();
    expect(buildTone(0.7, 49, 0.55)).toBeNull();
    // Même chiffre écrit (55,6 %) : pas de couleur pour un écart qu'on ne lit pas.
    expect(buildTone(0.5563, 400, 0.556)).toBeNull();
    expect(buildTone(0.5557, 400, 0.556)).toBeNull();
  });
});

const stats = (winRate: number, games: number, coreBaseline?: number) => {
  const s = sampleStats();
  s.coreItems = { ...s.coreItems, winRate, games };
  s.builds = [{ runes: s.runes.value, core: s.coreItems.value, games, winRate }];
  s.coreBaseline = coreBaseline;
  return s;
};

describe("page champion", () => {
  const page = (s: ReturnType<typeof stats>) => render(<BuildSection stats={s} catalog={null} />).container.querySelector(".bcard b")!;

  it.each([
    [0.58, 400, 0.556, "up"],
    [0.54, 400, 0.556, "down"],
    [0.61, 400, undefined, ""],
    [0.7, 38, 0.556, "thin"],
  ])("%s sur %s parties, moyenne %s : %s", (rate, games, base, classes) => {
    expect(page(stats(rate, games, base)).className).toBe(classes);
  });
});

describe("choix du build sur la fiche", () => {
  it("un seul build : montré, sans bouton", () => {
    render(<BuildSection stats={stats(0.56, 400)} catalog={null} />);
    expect(document.querySelectorAll(".bcard")).toHaveLength(1);
    expect(document.querySelector("button.bcard")).toBeNull();
  });

  it("un seul build mais plusieurs suites d'objets : elles se montrent à la place de la carte", () => {
    const one = { ...stats(0.56, 400), coreVariants: [[6655, 4645, 3089], [6655, 3157, 3089]].map((value) => ({ value, games: 400, winRate: 0.5 })) };
    const { rerender } = render(<BuildSection stats={one} catalog={null} />);
    expect(document.querySelector(".bcard")).toBeNull();
    expect(within(screen.getByRole("list", { name: "Builds" })).getAllByRole("listitem")).toHaveLength(2);
    // Plusieurs builds : les cartes, et le seul core du build choisi.
    rerender(<BuildSection stats={{ ...one, builds: [one.builds![0]!, one.builds![0]!] }} catalog={null} />);
    expect(document.querySelectorAll("button.bcard")).toHaveLength(2);
    expect(document.querySelector(".suites")).toBeNull();
  });
});

describe("4e et 5e objets", () => {
  it("un objet déjà dans les trois premiers n'est pas reproposé, ni deux fois le même", () => {
    const s = sampleStats();
    const row = (value: number) => ({ value, games: 50, winRate: 0.5 });
    const slots = [[], [], [], [row(3089), row(3157), row(3116)], [row(6655), row(3157)]];
    render(<BuildSection stats={s} catalog={null} details={sampleDetails({ games: 100, itemSlots: slots })} />);
    expect(within(screen.getByRole("group", { name: "4e et 5e" })).getAllByRole("button")).toHaveLength(2);
  });
});
