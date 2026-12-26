// « Ton choix » en cartes et écran Build à trois colonnes.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState, sampleStats, sampleTierlist, tierEntry } from "./fixtures";
import type { AppState } from "./generated/AppState";
import Settings from "./screens/Settings";
import { fakeBridge, type FakeBridge } from "./testing";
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
    await userEvent.click(await screen.findByRole("button", { name: "Tous" }));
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

  it("seulement le build : aucun onglet, l'import dit une fois", async () => {
    const bridge = show(built({ lastImport: null }));
    const panel = await screen.findByRole("region", { name: "Champion" });
    expect(screen.queryByRole("tab")).toBeNull();
    expect(panel.querySelectorAll("button.import")).toHaveLength(1);
    expect(screen.queryByRole("checkbox", { name: "Import auto au verrouillage" })).toBeNull();
    // Ni duel, ni parties de pros à aller chercher.
    expect(bridge.getCounters).not.toHaveBeenCalled();
    expect(bridge.getProBuilds).not.toHaveBeenCalled();
  });

  it("parts entières, sans minutes", async () => {
    show(built({ stats: two() }));
    const builds = await screen.findByRole("list", { name: "Builds" });
    expect(builds.querySelector("button b")!.textContent).toMatch(/^\d+\s?%$/);
    expect(screen.queryByText(/\d+ min/)).toBeNull();
  });

  it("aucune colonne ne devient un conteneur : l'échelle --d se mesure sur l'écran entier", () => {
    expect(css).not.toMatch(/\.sx-(builds|center|loadout|grid)[^{\n]*\{[^}]*container-type/);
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
    await userEvent.click(within(nav).getByRole("button", { name: "Sélection" }));
    const group = await screen.findByRole("group", { name: "Pool tous les rôles" });
    await userEvent.type(within(group).getByRole("combobox"), "Lux{Enter}");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ poolAny: [238, 99] }));
  });
});

describe("fond de l'écran Build", () => {
  it("l'illustration du champion est derrière toute la fenêtre, une seule fois", async () => {
    show(built());
    await screen.findByRole("region", { name: "Champion" });
    const images = document.querySelectorAll(".scene img");
    expect(images).toHaveLength(1);
    expect(images[0]!.closest("[aria-hidden]")).not.toBeNull();
    expect(images[0]).toHaveAttribute("src", expect.stringContaining("/champion/centered/"));
  });
});
