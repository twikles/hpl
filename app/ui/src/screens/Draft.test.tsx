import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState, sampleTierlist, tierEntry } from "../fixtures";
import type { AppState } from "../generated/AppState";
import { fakeBridge, type FakeBridge } from "../testing";

const names = sampleCatalog().championNames;
const [AHRI, JINX, THRESH, LEE, WUKONG, YASUO, DARIUS] = [103, 222, 412, 64, 62, 157, 122];

/** Voie mid : un champion banni, un pris, un hors-méta, trois libres. */
const entries = () => [
  tierEntry(AHRI, "mid", { grade: "S", score: 3, winRate: 0.53, games: 900 }),
  tierEntry(WUKONG, "mid", { grade: "A", score: 2, winRate: 0.51, games: 700 }),
  tierEntry(YASUO, "mid", { grade: "B", score: 1, winRate: 0.49, games: 400 }),
  tierEntry(JINX, "mid", { grade: "S", score: 4, winRate: 0.55, games: 600 }),
  tierEntry(THRESH, "mid", { grade: "S", score: 3.5, winRate: 0.54, games: 500 }),
  tierEntry(DARIUS, "mid", { grade: "D", score: 0.5, winRate: 0.46, games: 80, offMeta: true }),
  tierEntry(LEE, "jungle", { grade: "S", score: 5, winRate: 0.52, games: 900 }),
];
const picking = (over: Partial<AppState> = {}) =>
  sampleState({
    selection: null,
    stats: null,
    labels: null,
    draft: sampleDraft({ phase: "BAN_PICK", bans: [THRESH], allies: [{ championId: JINX, role: "adc", me: false, hovering: false }, { championId: 0, role: "mid", me: true, hovering: false }], enemies: [] }),
    ...over,
  });

function start(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: entries() }));
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}
const choice = () => screen.findByRole("region", { name: "Ton choix" });
const rows = async () => within(await within(await choice()).findByRole("list", { name: "Champions à choisir" })).getAllByRole("button");
const named = async () => (await rows()).map((r) => r.textContent ?? "");

describe("état B : « Ton choix »", () => {
  it("champions de mon rôle par tier, sans les bannis ni les pris, avec tier, victoires et parties", async () => {
    start(picking());
    const list = await named();
    expect(list).toHaveLength(3);
    expect(list[0]).toMatch(new RegExp(`${names[AHRI]}.*S.*53,0\\s%.*900`));
    expect(list[1]).toContain(names[WUKONG]!);
    expect(list[2]).toContain(names[YASUO]!);
    // Pas de colonnes de build avant mon choix.
    expect(screen.queryByRole("region", { name: "Sorts et objets" })).not.toBeInTheDocument();
  });

  it("un clic montre le build dans HPL sans rien toucher dans le client", async () => {
    const bridge = start(picking());
    await userEvent.click((await rows())[1]!);
    expect(await screen.findByRole("main", { name: names[WUKONG]! })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retour à la sélection" })).toBeInTheDocument();
    for (const call of [bridge.importNow, bridge.chooseBuild, bridge.setRole]) expect(call).not.toHaveBeenCalled();
  });

  it("hors-méta et recherche", async () => {
    const bridge = start(picking());
    await rows();
    await userEvent.click(within(await choice()).getByRole("switch", { name: "Hors-méta" }));
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null, true);
    expect(await named()).toHaveLength(4);
    await userEvent.type(within(await choice()).getByRole("searchbox", { name: "Rechercher un champion" }), names[YASUO]!.slice(0, 4));
    expect(await named()).toHaveLength(1);
    await userEvent.type(within(await choice()).getByRole("searchbox"), "zzz");
    expect(within(await choice()).getByText(/Aucun champion avec ces filtres/)).toBeInTheDocument();
  });

  it("sans tier list : « — », jamais 50 %", async () => {
    start(picking(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] })));
    const box = await choice();
    expect(await within(box).findByText(/Aucun champion avec ces filtres/)).toBeInTheDocument();
    const estimate = screen.getByRole("region", { name: "Estimation" });
    expect(estimate).toHaveTextContent("—");
    expect(estimate).not.toHaveTextContent("%");
  });

  it("champion survolé : toujours l'écran de choix, avec son build à portée", async () => {
    const state = picking({ selection: { gameId: 1, championId: AHRI, role: "mid", locked: false } });
    start(state);
    expect(await choice()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Voir le build de ${names[AHRI]}` })).toBeInTheDocument();
  });

  it("une fois le champion verrouillé : les trois colonnes, plus de liste", async () => {
    const bridge = start(picking());
    await choice();
    act(() => bridge.emit(sampleState({ draft: sampleDraft() })));
    expect(await screen.findByRole("region", { name: "Sorts et objets" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });

  it("en ARAM, pas d'écran de choix", async () => {
    start(picking({ queueId: 450 }));
    expect(await screen.findByRole("region", { name: "Sorts et objets" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });
});

describe("état C : après mon choix", () => {
  const locked = (over: Partial<AppState> = {}) => sampleState({ draft: sampleDraft(), ...over });

  it("l'adversaire se choisit dans une liste, et le duel suit", async () => {
    const bridge = start(locked(), (b) =>
      b.getCounters.mockResolvedValue({ opponentId: DARIUS, role: "mid", picks: [], locked: { championId: AHRI, games: 120, wins: 66, winRate: 0.55, step: "tier" }, ownedChecked: true }),
    );
    const vs = await screen.findByRole("combobox", { name: "Adversaire" });
    await userEvent.click(vs);
    await userEvent.click(screen.getByRole("option", { name: names[DARIUS]! }));
    expect(bridge.getCounters).toHaveBeenLastCalledWith(DARIUS, "mid", "DIAMOND", null, expect.anything());
    expect(await screen.findByText(new RegExp(`contre ${names[DARIUS]}`))).toBeInTheDocument();
    expect(screen.getByText("Runes et objets : les mêmes quel que soit l'adversaire.")).toBeInTheDocument();
  });

  it("chrono en m:ss", async () => {
    start(locked({ draft: sampleDraft({ endsAtMs: Date.now() + 83_000 }) }));
    expect(await screen.findByRole("timer")).toHaveTextContent(/1:2[23]/);
  });
});

describe("état D et E", () => {
  it("rôle sans build : un seul message à la place du centre et de la droite", async () => {
    start(sampleState({ draft: sampleDraft(), stats: null, statsError: "no_data" }));
    expect(await screen.findByRole("heading", { name: "Pas de build pour ce rôle" })).toBeInTheDocument();
    expect(screen.getByText("Pas assez de parties sur ce patch pour ce champion à ce rôle.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sorts et objets" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Champion" })).toBeInTheDocument();
  });

  it("lancement : « Lancement de la partie » à la place du chrono", async () => {
    start(sampleState({ draft: sampleDraft({ phase: "GAME_STARTING" }) }));
    expect(await screen.findByRole("timer")).toHaveTextContent("Lancement");
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });
});
