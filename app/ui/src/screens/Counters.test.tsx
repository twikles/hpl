import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState, sampleTierlist, tierEntry } from "../fixtures";
import type { AppState } from "../generated/AppState";
import type { CounterAdvice } from "../generated/CounterAdvice";
import type { CounterDuel } from "../generated/CounterDuel";
import { fakeBridge, type FakeBridge, buildTab } from "../testing";

// Adversaires de `sampleDraft` : 122, 245, 238, 51, 99. Seul 238 joue mid.
const entries = [
  tierEntry(238, "mid", { games: 900 }),
  tierEntry(122, "top", { games: 900 }),
  tierEntry(245, "jungle", { games: 900 }),
  tierEntry(51, "adc", { games: 900 }),
  tierEntry(99, "support", { games: 900 }),
  tierEntry(99, "mid", { games: 200 }),
  tierEntry(1, "mid", { games: 800, score: 0.55, winRate: 0.55 }),
  tierEntry(2, "mid", { games: 800, score: 0.54, winRate: 0.54 }),
  tierEntry(3, "mid", { games: 800, score: 0.53, winRate: 0.53 }),
  tierEntry(4, "mid", { games: 800, score: 0.52, winRate: 0.52 }),
];
const duel = (championId: number, games: number, wins: number, step: CounterDuel["step"] = "tier"): CounterDuel => ({
  championId,
  games,
  wins,
  winRate: wins / games,
  step,
});
const advice = (over: Partial<CounterAdvice> = {}): CounterAdvice => ({
  opponentId: 238,
  role: "mid",
  picks: [
    { duel: duel(1, 62, 34), mine: true },
    { duel: duel(2, 75, 42, "allRanks"), mine: false },
    { duel: duel(3, 58, 31, "twoPatches"), mine: false },
  ],
  locked: null,
  ownedChecked: true,
  ...over,
});

const picking = (over: Partial<AppState> = {}) =>
  sampleState({ draft: sampleDraft({ phase: "BAN_PICK" }), selection: null, stats: null, labels: null, queueId: 420, role: null, ...over });

function show(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  const catalog = sampleCatalog();
  bridge.getCatalog.mockResolvedValue({ ...catalog, championNames: { ...catalog.championNames, 103: "Ahri", 238: "Zed", 99: "Lux" } });
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries }));
  bridge.getCounters.mockResolvedValue(advice());
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const block = () => screen.findByRole("region", { name: "Contres" });
const rows = async () => within(await within(await block()).findByRole("list", { name: "Champions proposés" })).getAllByRole("listitem");

describe("Sélection : contres", () => {
  it("devine l'adversaire de voie et montre trois contres avec leurs chiffres", async () => {
    const bridge = show(picking());
    const list = await rows();
    expect(list).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Contre Zed" })).toHaveAttribute("aria-pressed", "true");
    expect(list[0]).toHaveTextContent("Tes champions");
    expect(list[0]).toHaveTextContent(/54,8\s%/);
    expect(list[0]).toHaveTextContent("62 parties");
    expect(list[0]).toHaveTextContent("ton rang");
    expect(list[1]).toHaveTextContent("tous rangs");
    expect(list[2]).toHaveTextContent("tous rangs, 2 patchs");
    expect(bridge.getCounters).toHaveBeenLastCalledWith(238, "mid", expect.anything(), null, expect.any(Array));
  });

  it("l'adversaire se change d'un clic", async () => {
    const bridge = show(picking());
    const who = await screen.findByRole("group", { name: "Adversaire" });
    expect(await within(who).findByRole("button", { name: "Zed", pressed: true })).toBeInTheDocument();
    await userEvent.click(within(who).getByRole("button", { name: "Lux" }));
    expect(bridge.getCounters).toHaveBeenLastCalledWith(99, "mid", expect.anything(), null, expect.any(Array));
  });

  it("sans adversaire révélé : rien à répéter de la liste, le bloc s'efface", async () => {
    const draft = sampleDraft();
    draft.enemies = draft.enemies.map((p) => ({ ...p, championId: 0 }));
    const bridge = show(picking({ draft }));
    await screen.findByRole("list", { name: "Ton équipe" });
    expect(screen.queryByRole("region", { name: "Contres" })).not.toBeInTheDocument();
    expect(bridge.getCounters).not.toHaveBeenCalled();
  });

  it("tier list en panne : l'adversaire reste à choisir à la main", async () => {
    const bridge = show(picking(), (b) => b.getTierlist.mockRejectedValue("unreachable"));
    await userEvent.click(await screen.findByRole("button", { name: "Contre" }));
    expect(await within(await block()).findByText("Choisis ton adversaire.")).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("group", { name: "Adversaire" })).getByRole("button", { name: "Lux" }));
    expect(bridge.getCounters).toHaveBeenLastCalledWith(99, expect.anything(), expect.anything(), null, expect.any(Array));
  });

  it("tier list en panne et personne en face : pas de question sans réponse possible", async () => {
    const draft = sampleDraft({ phase: "BAN_PICK" });
    draft.allies = draft.allies.map((p) => (p.me ? { ...p, championId: 0 } : p));
    draft.enemies = draft.enemies.map((p) => ({ ...p, championId: 0 }));
    show(picking({ draft }), (b) => b.getTierlist.mockRejectedValue("unreachable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur de stats injoignable");
    expect(screen.queryByText("Ton adversaire")).toBeNull();
    expect(screen.queryByRole("region", { name: "Contres" })).toBeNull();
  });

  it("un seul contre est un chiffre, pas un conseil", async () => {
    show(picking(), (b) => b.getCounters.mockResolvedValue(advice({ picks: [{ duel: duel(1, 62, 34), mine: false }] })));
    const region = await block();
    expect(await within(region).findByText(/.+ : .+ contre .+/)).toHaveTextContent(/54,8\s%.*62 parties/);
    expect(within(region).queryByRole("list", { name: "Champions proposés" })).not.toBeInTheDocument();
    expect(region).not.toHaveTextContent("Contre Zed");
  });

  it("aucun contre : le dit, sans remplir", async () => {
    show(picking(), (b) => b.getCounters.mockResolvedValue(advice({ picks: [] })));
    expect(await within(await block()).findByText("Pas assez de parties.")).toBeInTheDocument();
  });

  it("serveur injoignable : le dit et propose de réessayer", async () => {
    const bridge = show(picking(), (b) => b.getCounters.mockRejectedValue("unreachable"));
    const region = await block();
    await userEvent.click(await within(region).findByRole("button", { name: "Réessayer" }));
    expect(bridge.getCounters.mock.calls.length).toBeGreaterThan(1);
  });

  it("après verrouillage : une seule ligne, mon champion contre le sien", async () => {
    show(sampleState({ draft: sampleDraft(), queueId: 420 }), (b) => b.getCounters.mockResolvedValue(advice({ locked: duel(103, 812, 425) })));
    await buildTab("Duel");
    const region = await block();
    expect(await within(region).findByText(/contre Zed/)).toHaveTextContent(/52,3\s%.*812 parties/);
    expect(within(region).queryByRole("list", { name: "Champions proposés" })).not.toBeInTheDocument();
  });

  it("masqué en ARAM", async () => {
    show(picking({ queueId: 450 }));
    await screen.findByRole("list", { name: "Ton équipe" });
    expect(screen.queryByRole("region", { name: "Contres" })).not.toBeInTheDocument();
  });

  it("un clic affiche le build sans rien sélectionner ni importer", async () => {
    const bridge = show(picking());
    const list = await rows();
    await userEvent.click(within(list[1]!).getByRole("button"));
    expect(await screen.findByRole("button", { name: "Retour à la sélection" })).toBeInTheDocument();
    // La voie de la sélection, pas la plus jouée du champion.
    await vi.waitFor(() => expect(bridge.getChampionStats).toHaveBeenLastCalledWith(2, "mid", expect.anything(), null));
    expect(bridge.importNow).not.toHaveBeenCalled();
    expect(bridge.chooseBuild).not.toHaveBeenCalled();
    expect(bridge.setRole).not.toHaveBeenCalled();
  });

  it("les nouveaux bans redemandent les contres", async () => {
    const bridge = show(picking());
    await rows();
    const before = bridge.getCounters.mock.calls.length;
    act(() => bridge.emit(picking({ draft: sampleDraft({ bans: [1] }) })));
    await rows();
    expect(bridge.getCounters.mock.calls.length).toBeGreaterThan(before);
  });
});
