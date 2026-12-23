// Sélection des champions : bans, liste sans doublon, lisibilité, sans build.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState, sampleTierlist, tierEntry } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge, type FakeBridge } from "./testing";
import css from "./theme.css?raw";

const mid = (id: number, winRate: number, pickRate: number, games = 900) => tierEntry(id, "mid", { winRate, pickRate, games, score: winRate });
// 238 : fort et très joué ; 99 : plus fort, rare ; 1 : très joué mais perdant ; 2 : trop peu de parties.
const entries = [mid(238, 0.52, 0.2), mid(99, 0.55, 0.02), mid(1, 0.48, 0.3), mid(2, 0.6, 0.1, 10), mid(4, 0.51, 0.05)];

function show(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  const catalog = sampleCatalog();
  bridge.getCatalog.mockResolvedValue({ ...catalog, championNames: { ...catalog.championNames, 238: "Zed", 99: "Lux", 4: "Twisted Fate" } });
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries }));
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const picking = (draft: Parameters<typeof sampleDraft>[0] = {}) => {
  const d = sampleDraft({ phase: "BAN_PICK", ...draft });
  d.allies = d.allies.map((p) => (p.me ? { ...p, championId: 0 } : p));
  d.enemies = d.enemies.map((p) => ({ ...p, championId: 0 }));
  return sampleState({ selection: null, stats: null, labels: null, role: null, queueId: 420, draft: d });
};
const rule = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector} {`)).join("\n");

afterEach(() => localStorage.clear());

describe("pendant les bans", () => {
  it("propose qui bannir : forts et joués sur ma voie, le plus gênant d'abord", async () => {
    show(picking({ banning: true }));
    const bans = await screen.findByRole("list", { name: "Bans proposés" });
    const names = within(bans).getAllByRole("listitem").map((li) => li.querySelector(".sx-pool-name")!.textContent);
    expect(names).toEqual(["Zed", "Lux", "Twisted Fate"]);
    expect(within(bans).getAllByRole("listitem")[0]).toHaveTextContent(/52,0\s%.*joué.*20,0\s%/);
    expect(screen.queryByRole("region", { name: "Contres" })).toBeNull();
  });

  it("ni les champions bannis ni ceux que visent mes alliés", async () => {
    const state = picking({ banning: true, bans: [238] });
    state.draft!.allies[0] = { ...state.draft!.allies[0]!, championId: 99, hovering: true };
    state.draft!.allies.push();
    show(state);
    expect(await screen.findByText(/Pas assez de parties pour conseiller un ban/)).toBeInTheDocument();
  });

  it("« Ton choix » reste à un clic, et revient seul après les bans", async () => {
    show(picking({ banning: true }));
    await screen.findByRole("list", { name: "Bans proposés" });
    await userEvent.click(screen.getByRole("button", { name: "Ton choix" }));
    expect(await screen.findByRole("list", { name: "Champions à choisir" })).toBeInTheDocument();
  });

  it("hors bans, pas de bascule", async () => {
    show(picking());
    await screen.findByRole("list", { name: "Champions à choisir" });
    expect(screen.queryByRole("button", { name: "À bannir" })).toBeNull();
  });
});

describe("« Ton choix »", () => {
  it("sans adversaire, la liste n'est pas répétée en « bons choix »", async () => {
    const bridge = show(picking());
    const pool = await screen.findByRole("list", { name: "Champions à choisir" });
    expect(screen.queryByRole("list", { name: "Champions proposés" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Contres" })).toBeNull();
    expect(bridge.getCounters).not.toHaveBeenCalled();
    // Peu de champions : des cartes illustrées, pas trois lignes sur un écran vide.
    expect(pool).toHaveClass("few");
  });
});

describe("lisibilité", () => {
  it("une case vide ne reprend pas le style d'un écran vide", async () => {
    show(picking());
    await screen.findByRole("list", { name: "Équipe adverse" });
    expect(document.querySelector(".sx-card.empty")).toBeNull();
    expect(document.querySelector(".sx-card.blank")).not.toBeNull();
  });

  it("les colonnes gardent leurs textes cachés ; les pourcentages ne se chevauchent pas", () => {
    expect(rule(".sx-grid > *")).toContain("position: relative");
    expect(rule(".sx-items.grid")).toContain("auto-fill");
    expect(css).not.toMatch(/\.sx-[^{\n]*\{[^}\n]*font-size: max\(9px/);
  });

  it("les fragments ont leur icône", async () => {
    show(sampleState({ draft: sampleDraft() }));
    await screen.findByText("Fragments");
    expect(document.querySelectorAll(".sx-shards .chip img")).toHaveLength(3);
  });
});

describe("sans build", () => {
  it("la fiche du champion est à un clic, sans rangée de tirets", async () => {
    const bridge = show(sampleState({ draft: sampleDraft(), stats: null, statsError: "no_data" }));
    await userEvent.click(await screen.findByRole("button", { name: "Voir la fiche du champion" }));
    expect(await screen.findByRole("button", { name: "Retour à la sélection" })).toBeInTheDocument();
    expect(bridge.getChampionStats).toHaveBeenCalled();
  });

  it("pas de chiffres vides dans la colonne", async () => {
    show(sampleState({ draft: sampleDraft(), stats: null, statsError: "no_data" }));
    await screen.findByText("Pas de build pour ce rôle");
    expect(document.querySelector(".sx-figures")).toBeNull();
  });
});
