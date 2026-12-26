// « Ton choix » en cartes et écran Build à trois colonnes.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleDetails, sampleDraft, sampleProBuilds, sampleSettings, sampleState, sampleStats, sampleTierlist, tierEntry } from "./fixtures";
import type { AppState } from "./generated/AppState";
import Settings from "./screens/Settings";
import { fakeBridge, type FakeBridge, buildTab } from "./testing";
import css from "./theme-source";
import screens from "./scene/screens.css?raw";

const catalog = sampleCatalog();
const named = { ...catalog, championNames: { ...catalog.championNames, 238: "Zed", 99: "Lux" } };

function show(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getCatalog.mockResolvedValue(named);
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const picking = () => {
  const d = sampleDraft({ phase: "BAN_PICK" });
  d.allies = d.allies.map((p) => (p.me ? { ...p, championId: 0 } : p));
  d.enemies = d.enemies.map((p) => ({ ...p, championId: 0 }));
  return sampleState({ selection: null, stats: null, labels: null, role: null, queueId: 420, draft: d });
};
const many = Array.from({ length: 30 }, (_, i) => tierEntry(1000 + i, "mid", { winRate: 0.52, games: i === 1 ? 20 : 900, score: 1 - i / 100 }));
const built = (over: Partial<AppState> = {}) => sampleState({ draft: sampleDraft(), queueId: 420, ...over });

describe("« Ton choix » en cartes", () => {
  it("même nombreux : des cartes illustrées, un nom et un seul chiffre, le reste en infobulle", async () => {
    show(picking(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: many })));
    await userEvent.click(await screen.findByRole("button", { name: "Tous les champions" }));
    const items = within(await screen.findByRole("list", { name: "Champions à choisir" })).getAllByRole("listitem");
    expect(items).toHaveLength(30);
    const card = items[0]!.querySelector("button")!;
    expect([...card.children].filter((c) => c.tagName !== "IMG").map((c) => c.tagName)).toEqual(["STRONG", "B", "SPAN"]);
    expect(card.querySelector("b")).toHaveTextContent(/^52,0\s%$/);
    expect(card).toHaveAttribute("data-tip", expect.stringContaining("Tier "));
    expect(card).toHaveAttribute("data-tip", expect.stringContaining("900"));
    expect(items[1]!.querySelector("b")).toHaveClass("thin");
  });
});

describe("longue liste", () => {
  it("défile dans sa zone, pas avec tout l'écran : les textes cachés y restent", () => {
    expect(screens.split("\n").find((l) => l.startsWith(".pk-body {"))).toContain("position: relative");
  });
});

/** Une liste de builds n'a de sens qu'à partir de deux. */
const two = () => {
  const stats = sampleStats();
  const one = { runes: stats.runes.value, core: stats.coreItems.value, games: 400, winRate: 0.53 };
  return { ...stats, builds: [one, { ...one, core: [...one.core].reverse() }] };
};

describe("écran Build", () => {
  it("le panneau va droit aux builds, sans rangée de chiffres ; l'état du champion n'est que lu", async () => {
    show(built({ stats: two() }));
    await screen.findByRole("list", { name: "Builds" });
    expect(document.querySelector(".sx-figures")).toBeNull();
    expect(screen.getByText("rôle assigné : Mid").closest("p")).toHaveClass("sr-only");
  });

  it("dit contre qui le build est calculé, et ne prétend plus le contraire", async () => {
    show(built({ stats: { ...sampleStats(), versus: { championId: 238, games: 412 } } }));
    expect(await screen.findByText("Build contre Zed, 412 parties")).toBeInTheDocument();
    expect(screen.queryByText(/les mêmes quel que soit l'adversaire/)).toBeNull();
  });

  it("l'import est dans l'en-tête du panneau, une fois, quel que soit l'onglet", async () => {
    show(built({ lastImport: null }));
    await screen.findByRole("tablist", { name: "Détails du build" });
    expect(document.querySelectorAll(".bp > header button.import")).toHaveLength(1);
    await buildTab("Arbre de runes");
    expect(document.querySelector(".sx-runes-head h3")).toHaveTextContent(/^Runes$/);
    expect(document.querySelector(".sx-runes-head button.import")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Import auto au verrouillage" })).toBeNull();
    expect(document.querySelector(".sx-runes-head small")).toHaveClass("sr-only");
  });

  it("rien qui ne soit sur la maquette : ni contres visibles, ni filtre des pros, ni « build contre » écrit", async () => {
    show(built({ stats: { ...sampleStats(), versus: { championId: 238, games: 412 } } }), (b) => b.getProBuilds.mockResolvedValue(sampleProBuilds()));
    expect(await screen.findByText("Build contre Zed, 412 parties")).toHaveClass("sr-only");
    await buildTab("Pros");
    await screen.findByRole("list", { name: /pros/i });
    expect(screen.queryByRole("button", { name: "EUW" })).toBeNull();
  });

  it("une identité de pro non confirmée reste marquée à l'écran", async () => {
    const data = sampleProBuilds();
    data.games = data.games.map((g, i) => ({ ...g, probable: i === 0 }));
    show(built(), (b) => b.getProBuilds.mockResolvedValue(data));
    await buildTab("Pros");
    const list = await screen.findByRole("list", { name: /pros/i });
    const flags = list.querySelectorAll(".pro-flag");
    expect(flags).toHaveLength(1);
    expect(flags[0]).not.toHaveClass("sr-only");
    expect(flags[0]).toHaveAttribute("data-tip", expect.stringMatching(/.+/));
  });

  it("parts entières, et ni bottes ni minutes", async () => {
    show(built({ stats: two() }));
    const builds = await screen.findByRole("list", { name: "Builds" });
    expect(builds.querySelector("button > b")!.textContent).toMatch(/^\d+\s?%$/);
    expect(screen.queryByText("Bottes")).toBeNull();
    expect(screen.queryByText(/\d+ min/)).toBeNull();
  });

  it("aucune colonne ne devient un conteneur : l'échelle --d se mesure sur l'écran entier", () => {
    expect(css).not.toMatch(/\.sx-(builds|center|loadout|grid)[^{\n]*\{[^}]*container-type/);
  });

  it("le bloc des pros non plus", () => {
    expect(css).not.toMatch(/\.pro\.compact[^{\n]*\{[^}]*container-type/);
  });

  it("colonnes de la maquette : 332, le reste, 266", () => {
    const grid = css.split("\n").filter((l) => l.startsWith(".sx-grid {")).join("");
    expect(grid).toContain("332 * var(--d)");
    expect(grid).toContain("266 * var(--d)");
  });

  it("les fragments en grille de trois rangées, le choisi nommé", async () => {
    show(built());
    await buildTab("Arbre de runes");
    await screen.findByText("Fragments");
    const rows = [...document.querySelectorAll(".sx-shard-row")];
    expect(rows.map((r) => r.querySelectorAll(":scope > span").length)).toEqual([3, 3, 3]);
    expect(rows.map((r) => r.querySelectorAll(":scope > span.on .sr-only").length)).toEqual([1, 1, 1]);
  });

  it("les objets complétés à part des situationnels", async () => {
    const rated = (value: number, games: number) => ({ value, games, wins: games / 2, winRate: 0.5 });
    const itemSlots = [[1, 2, 3, 4, 5, 6].map((n) => rated(3000 + n, 100 - n))];
    show(built(), (b) => b.getChampionDetails.mockResolvedValue(sampleDetails({ itemSlots })));
    await buildTab("Objets");
    const done = await screen.findByRole("list", { name: "Objets complétés" });
    expect(within(done).getAllByRole("listitem")).toHaveLength(3);
    expect(within(screen.getByRole("list", { name: "Situationnels" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("la part vient de tous les objets complétés, pas des listes tronquées par emplacement", async () => {
    const rated = (value: number, games: number) => ({ value, games, winRate: 0.5 });
    const details = sampleDetails({ games: 100, itemSlots: [[rated(3001, 10)]], completedItems: [rated(3001, 40), rated(3002, 25)] });
    show(built(), (b) => b.getChampionDetails.mockResolvedValue(details));
    await buildTab("Objets");
    const done = await screen.findByRole("list", { name: "Objets complétés" });
    expect(within(done).getAllByRole("listitem").map((li) => li.querySelector("small")?.textContent)).toEqual([expect.stringMatching(/^40\s%$/), expect.stringMatching(/^25\s%$/)]);
  });
});

describe("Réglages : pool de tous les rôles", () => {
  it("s'édite comme les autres", async () => {
    const bridge = fakeBridge(null, { ...sampleSettings(), poolAny: [238] });
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings catalog={named} />
      </BridgeContext.Provider>,
    );
    const nav = await screen.findByRole("navigation", { name: "Rubriques des réglages" });
    await userEvent.click(within(nav).getByRole("button", { name: "Sélection des champions" }));
    const group = await screen.findByRole("group", { name: "Pool tous les rôles" });
    await userEvent.type(within(group).getByRole("combobox"), "Lux{Enter}");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ poolAny: [238, 99] }));
  });
});

describe("fond de l'écran Build", () => {
  it("l'illustration du champion est derrière toute la fenêtre, une seule fois", async () => {
    show(built());
    await screen.findByRole("tab", { name: "L'essentiel" });
    const images = document.querySelectorAll(".scene img");
    expect(images).toHaveLength(1);
    expect(images[0]!.closest("[aria-hidden]")).not.toBeNull();
    expect(images[0]).toHaveAttribute("src", expect.stringContaining("/champion/centered/"));
  });
});
