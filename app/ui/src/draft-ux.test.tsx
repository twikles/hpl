// Sélection des champions : bans, liste sans doublon, lisibilité, sans build.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import Settings from "./screens/Settings";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleDraft, sampleProfile, sampleSettings, sampleState, sampleTierlist, tierEntry } from "./fixtures";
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
  it("prépare le choix : « Qui jouer ? », sans conseil de ban ni bascule, bannis écartés", async () => {
    show(picking({ bans: [99] }));
    const list = await screen.findByRole("list", { name: "Champions à choisir" });
    expect(screen.getByRole("heading", { name: /Qui jouer/ })).toBeInTheDocument();
    expect(screen.queryByText(/Qui bannir|Ton ban/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Bannir|Choisir/ })).toBeNull();
    expect(within(list).getByText("Zed")).toBeInTheDocument();
    expect(within(list).queryByText("Lux")).toBeNull();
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
    await screen.findByRole("list", { name: "Champions à choisir" });
    return screen.getByRole("region", { name: "Ton choix" });
  };

  it("écrit victoires et défaites sur la période lue, sans pourcentage", async () => {
    const cards = await mine();
    const group = await within(cards).findByRole("list", { name: "Tes champions" });
    expect(within(cards).getByText("tes 9 dernières parties")).toBeInTheDocument();
    const [card, ...others] = within(group).getAllByRole("button");
    expect(others).toHaveLength(0);
    expect(card).toHaveTextContent(/Zed.*2 V · 1 D/);
    expect(card).not.toHaveTextContent("%");
    expect(card!.getAttribute("data-tip")).toContain("Tes 9 dernières parties : 2V 1D avec ce champion");
  });

  it("rien d'un autre joueur que moi", async () => {
    const cards = await mine({ gameName: "Autre", tagLine: "EUW" });
    await new Promise((done) => setTimeout(done, 50));
    expect(within(cards).queryByRole("list", { name: "Tes champions" })).toBeNull();
    expect(cards.innerHTML).not.toContain("dernières parties");
  });
});

describe("Réglages", () => {
  it("plus de liste de bans", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState(), sampleSettings())}>
        <Settings catalog={sampleCatalog()} />
      </BridgeContext.Provider>,
    );
    const nav = await screen.findByRole("navigation", { name: "Rubriques des réglages" });
    await userEvent.click(within(nav).getByRole("button", { name: "Sélection des champions" }));
    expect((await screen.findAllByRole("combobox")).length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/liste de bans|à bannir/i);
  });
});

describe("« Ton choix »", () => {
  it("sans adversaire, la liste n'est pas répétée en « bons choix »", async () => {
    const bridge = show(picking());
    const pool = await screen.findByRole("list", { name: "Champions à choisir" });
    expect(screen.queryByRole("list", { name: "Champions proposés" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Contres" })).toBeNull();
    expect(bridge.getCounters).not.toHaveBeenCalled();
    // Des cartes illustrées, pas des lignes.
    for (const li of within(pool).getAllByRole("listitem")) expect(li.querySelector("button.pk-card")).not.toBeNull();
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
