// Sélection des champions : bans, liste sans doublon, lisibilité, sans build.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import Settings from "./screens/Settings";
import { BridgeContext } from "./bridge";
import { sampleBans, sampleCatalog, sampleDraft, sampleProfile, sampleSettings, sampleState, sampleTierlist, tierEntry } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge, type FakeBridge, buildTab } from "./testing";
import css from "./theme-source";

const mid = (id: number, winRate: number, pickRate: number, games = 900) => tierEntry(id, "mid", { winRate, pickRate, games, score: winRate });
// 238 : fort et très joué ; 99 : plus fort, rare ; 1 : très joué mais perdant ; 2 : trop peu de parties.
const entries = [mid(238, 0.52, 0.2), mid(99, 0.55, 0.02), mid(1, 0.48, 0.3), mid(2, 0.6, 0.1, 10), mid(4, 0.51, 0.05)];

function show(state: AppState, prepare: (b: FakeBridge) => void = () => {}, tab: "selection" | "home" = "selection") {
  const bridge = fakeBridge(state, sampleSettings());
  const catalog = sampleCatalog();
  bridge.getCatalog.mockResolvedValue({ ...catalog, championNames: { ...catalog.championNames, 238: "Zed", 99: "Lux", 4: "Twisted Fate" } });
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries }));
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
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
  const sugg = (championId: number, gain: number) => ({ championId, games: 900, winRate: 0.53, pickRate: 0.1, gain });
  const answer = (...entries: ReturnType<typeof sugg>[]) => (b: FakeBridge) => b.getBanSuggestions.mockResolvedValue(sampleBans({ entries }));
  const three = answer(sugg(238, 0.012), sugg(99, 0.004), sugg(4, -0.002));
  const banning = (draft: Parameters<typeof sampleDraft>[0] = {}, banList: number[] = []) => {
    const state = picking({ banning: true, ...draft });
    return { state, banList };
  };
  function open(prepare: (b: FakeBridge) => void, { state, banList } = banning()) {
    return show(state, (b) => {
      b.getSettings.mockResolvedValue({ ...sampleSettings(), banList });
      prepare(b);
    });
  }
  const list = () => screen.findByRole("list", { name: "Bans proposés" });
  const names = async () => within(await list()).getAllByRole("listitem").map((li) => li.querySelector(".sx-adv-name")!.textContent);

  it("montre les bans du serveur pour ma voie, avec le gain au-dessus de chaque carte", async () => {
    const bridge = open(three);
    expect(await names()).toEqual(["Zed", "Lux", "Twisted Fate"]);
    const gains = [...(await list()).querySelectorAll(".sx-adv-gain")];
    expect(gains.map((g) => g.textContent!.replace(/\s/g, ""))).toEqual(["+1,20pt", "+0,40pt", "−0,20pt"]);
    expect(gains.map((g) => g.classList.contains("hot"))).toEqual([true, false, false]);
    expect(bridge.getBanSuggestions).toHaveBeenCalledWith(["mid"], expect.anything(), null);
    expect(screen.queryByRole("region", { name: "Contres" })).toBeNull();
  });

  it("ni les champions bannis ni ceux que vise un allié, et jamais un choix unique", async () => {
    const pick = banning({ bans: [238] });
    pick.state.draft!.allies[0] = { ...pick.state.draft!.allies[0]!, championId: 99, hovering: true };
    open(three, pick);
    expect(await screen.findByText(/Pas assez de parties pour conseiller un ban/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Bans proposés" })).toBeNull();
  });

  it("ma liste de bans passe en tête, sans doublon", async () => {
    open(three, banning({ bans: [1] }, [1, 4, 2]));
    expect(await names()).toEqual(["Twisted Fate", expect.any(String), "Zed", "Lux"]);
    expect(within(await list()).getAllByText("Ta liste")).toHaveLength(2);
  });

  it("serveur ancien : le dit, ma liste reste", async () => {
    open((b) => b.getBanSuggestions.mockRejectedValue("not_found"), banning({}, [238, 99]));
    expect(await screen.findByText("Le serveur ne propose pas encore les bans.")).toBeInTheDocument();
    expect(await names()).toEqual(["Zed", "Lux"]);
  });

  it("serveur injoignable : réessayer", async () => {
    const bridge = open((b) => b.getBanSuggestions.mockRejectedValue("unreachable"));
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(bridge.getBanSuggestions.mock.calls.length).toBeGreaterThan(1);
  });

  it("la recherche trouve n'importe quel champion, la carte ouvre sa fiche", async () => {
    open(three);
    await list();
    await userEvent.type(screen.getByRole("searchbox"), "lux");
    expect(await names()).toEqual(["Lux"]);
    await userEvent.click(within(await list()).getByRole("button"));
    expect(await screen.findByRole("button", { name: "Retour à la sélection" })).toBeInTheDocument();
  });

  it("« Ton choix » reste à un clic", async () => {
    open(three);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Ton choix" }));
    expect(await screen.findByRole("list", { name: "Champions à choisir" })).toBeInTheDocument();
  });

  it("hors bans, pas de bascule", async () => {
    const bridge = show(picking());
    await screen.findByRole("list", { name: "Champions à choisir" });
    expect(screen.queryByRole("button", { name: "Ton ban" })).toBeNull();
    expect(bridge.getBanSuggestions).not.toHaveBeenCalled();
  });
});

describe("« Ton choix » : ton bilan récent", () => {
  const champ = (championId: number, games: number, wins: number) => ({ championId, championName: "", games, wins, kills: 0, deaths: 0, assists: 0 });
  const profile = (over = {}) =>
    sampleProfile({ recent: { games: 9, wins: 5 }, topChampions: [champ(238, 3, 2)], ...over });
  const mine = async (who: Parameters<typeof profile>[0] = {}) => {
    // Le profil est lu par l'accueil, l'écran d'ouverture : la Sélection ne le demande pas.
    const bridge = show(picking(), (b) => b.getProfile.mockResolvedValue(profile(who)), "home");
    await vi.waitFor(() => expect(bridge.getProfile).toHaveBeenCalled());
    const nav = await screen.findByRole("navigation", { name: "Navigation" });
    await userEvent.click(within(nav).getByRole("button", { name: /Sélection/ }));
    const cards = await screen.findByRole("list", { name: "Champions à choisir" });
    return cards;
  };

  it("écrit victoires et défaites sur la période lue, sans pourcentage", async () => {
    const cards = await mine();
    const line = await within(cards).findByText("9 dern. : 2V 1D");
    const card = line.closest("button")!;
    expect(card).toHaveTextContent("Zed");
    expect(card.getAttribute("data-tip")).toContain("Tes 9 dernières parties : 2V 1D avec ce champion");
    expect(within(cards).getAllByText(/dern\. :/)).toHaveLength(1);
  });

  it("rien d'un autre joueur que moi", async () => {
    const cards = await mine({ gameName: "Autre", tagLine: "EUW" });
    await new Promise((done) => setTimeout(done, 50));
    expect(within(cards).queryByText(/dern\. :/)).toBeNull();
  });
});

describe("Réglages : liste de bans", () => {
  it("s'ajoute et se retire", async () => {
    const bridge = fakeBridge(sampleState(), { ...sampleSettings(), banList: [238] });
    const catalog = sampleCatalog();
    bridge.getCatalog.mockResolvedValue({ ...catalog, championNames: { ...catalog.championNames, 238: "Zed", 99: "Lux" } });
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings catalog={{ ...catalog, championNames: { ...catalog.championNames, 238: "Zed", 99: "Lux" } }} />
      </BridgeContext.Provider>,
    );
    const nav = await screen.findByRole("navigation", { name: "Rubriques des réglages" });
    await userEvent.click(within(nav).getByRole("button", { name: "Sélection des champions" }));
    const group = await screen.findByRole("group", { name: "Champions à bannir" });
    await userEvent.type(within(group).getByRole("combobox"), "Lux");
    await userEvent.click(within(group).getByRole("button", { name: "Ajouter" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ banList: [238, 99] }));
    await userEvent.click(within(group).getByRole("button", { name: "Retirer Zed" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ banList: [99] }));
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
    expect(pool).toHaveClass("sx-cards");
  });
});

describe("lisibilité", () => {
  it("une case vide ne reprend pas le style d'un écran vide", async () => {
    show(picking());
    await screen.findByRole("list", { name: "Équipe adverse" });
    expect(document.querySelector(".dr-team li.empty")).toBeNull();
    expect(document.querySelector(".dr-team li.blank")).not.toBeNull();
  });

  it("les colonnes gardent leurs textes cachés ; les pourcentages ne se chevauchent pas", () => {
    expect(rule(".sx-grid > *")).toContain("position: relative");
    expect(rule(".sx-items.grid")).toContain("auto-fill");
    expect(css).not.toMatch(/\.sx-[^{\n]*\{[^}\n]*font-size: max\(9px/);
  });

  it("les fragments ont leur icône", async () => {
    show(sampleState({ draft: sampleDraft() }));
    await screen.findByRole("tab", { name: "Arbre de runes" });
    expect(document.querySelectorAll(".bp-page .shard img")).toHaveLength(3);
    await buildTab("Arbre de runes");
    await screen.findByText("Fragments");
    expect(document.querySelectorAll(".sx-shards .on img")).toHaveLength(3);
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
