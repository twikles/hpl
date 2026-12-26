import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleCatalog, sampleDetails, sampleStats } from "../../fixtures";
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

describe("objets après le core, rang par rang", () => {
  const catalog = { ...sampleCatalog(), itemNames: Object.fromEntries([3157, 4645, 3135, 3165, 3102].map((id) => [id, `Objet ${id}`])) };
  const row = (value: number, games: number) => ({ value, games, winRate: 0.5 });
  const next = (label: string) => screen.queryAllByRole("group", { name: label }).map((g) => within(g).queryAllByRole("button").map((b) => b.getAttribute("aria-label")));
  const two = { ...stats(0.56, 400), coreVariants: [[6655, 4645, 3089], [6655, 3157, 3089]].map((value) => ({ value, games: 400, winRate: 0.5 })) };
  // Une partie sur dix atteint le 4e objet.
  const itemSlots = [[], [], [], [row(3157, 279), row(4645, 207), row(3135, 160), row(3036, 9)], [row(3135, 60), row(3157, 40)]];
  const slotGames = [10326, 10326, 9000, 1000, 100, 0];

  it("trop peu de parties après un core : celles du champion, moins les seuls objets de la ligne", () => {
    render(<BuildSection stats={two} catalog={catalog} details={sampleDetails({ games: 10326, itemSlots, slotGames })} />);
    expect(next("4e")).toEqual([["Objet 3157", "Objet 3135"], ["Objet 4645", "Objet 3135"]]);
    expect(next("5e")).toHaveLength(2);
    expect(next("6e")).toHaveLength(0);
    // La part se compte sur les parties arrivées à ce rang, pas sur toutes.
    expect(screen.getAllByRole("group", { name: "4e" })[0]).toHaveTextContent(/28\s%/);
    expect(screen.getAllByRole("group", { name: "4e" })[0]).toHaveTextContent("tous cores confondus");
  });

  it("assez de parties après un core, quel que soit l'ordre : les siennes", () => {
    const afterCore = [{ core: [3089, 4645, 6655], ranks: [{ games: 50, items: [row(3165, 40)] }, { games: 29, items: [row(3102, 20)] }] }];
    render(<BuildSection stats={two} catalog={catalog} details={sampleDetails({ games: 10326, itemSlots, slotGames, afterCore })} />);
    const [first, second] = screen.getAllByRole("group", { name: "4e" });
    expect(first).toHaveTextContent(/80\s%/);
    expect(first).not.toHaveTextContent("tous cores confondus");
    expect(within(first!).getAllByRole("button")).toHaveLength(1);
    expect(within(second!).getAllByRole("button")).toHaveLength(2);
    // 29 parties au 5e : pas assez.
    expect(screen.getAllByRole("group", { name: "5e" })[0]).toHaveTextContent("tous cores confondus");
  });

  it("comme l'overlay : l'objet mis en avant à un rang n'est pas déjà celui du rang d'avant", () => {
    const ranks = [{ games: 200, items: [row(3165, 90), row(3102, 60)] }, { games: 80, items: [row(3165, 40), row(3102, 30)] }, { games: 0, items: [] }];
    render(<BuildSection stats={sampleStats()} catalog={catalog} details={sampleDetails({ afterCore: [{ core: [3089, 4645, 6655], ranks }] })} />);
    expect(next("4e")).toEqual([["Objet 3165", "Objet 3102"]]);
    expect(next("5e")).toEqual([["Objet 3102"]]);
  });

  it("Jarvan IV : le seul 5e objet assez joué est déjà le 4e : pas de colonne vide", () => {
    // Diamant et plus : 60 parties au 5e rang, un seul objet au-dessus de dix.
    const slots = [[], [], [], [row(3165, 50), row(3157, 30)], [row(3165, 17), row(3102, 6)]];
    render(<BuildSection stats={two} catalog={catalog} details={sampleDetails({ games: 2877, itemSlots: slots, slotGames: [2861, 2660, 1900, 249, 60, 0] })} />);
    expect(next("4e")).toHaveLength(2);
    expect(next("5e")).toHaveLength(0);
    expect(screen.queryByText("5e")).toBeNull();
  });

  it("un ancien serveur ne dit pas combien de parties arrivent à un rang : les objets listés font le compte", () => {
    render(<BuildSection stats={sampleStats()} catalog={catalog} details={sampleDetails({ games: 100, itemSlots: [[], [], [], [row(3089, 50), row(3157, 50)]] })} />);
    expect(next("4e")).toHaveLength(1);
    expect(screen.getByRole("group", { name: "4e" })).toHaveTextContent(/50\s%/);
  });
});
