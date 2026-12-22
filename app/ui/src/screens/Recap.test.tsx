import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleHistory, sampleRecap, sampleState } from "../fixtures";
import type { AppState } from "../generated/AppState";
import type { PlayerScore } from "../generated/PlayerScore";
import type { TabProps } from "../tabs";
import { fakeBridge, type FakeBridge } from "../testing";
import Recap from "./Recap";

const props = (over: Partial<AppState> = {}): TabProps => ({
  state: sampleState({ lcu: "connected", phase: "idle", selection: null, ...over }),
  player: null as never,
  catalog: sampleCatalog(),
  onSearch: vi.fn(),
  onBack: vi.fn(),
  onSettings: vi.fn(),
  onNavigate: vi.fn(),
  championId: null,
  onChampion: vi.fn(),
});

function setup(bridge: FakeBridge = fakeBridge(null), over: Partial<AppState> = {}) {
  render(
    <BridgeContext.Provider value={bridge}>
      <Recap {...props(over)} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const stat = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;

const score: PlayerScore = {
  puuid: "puuid-me",
  score: 7.8,
  points: 78,
  rank: 3,
  axes: { combat: null, survival: null, vision: null, objectives: null, farm: null },
  bestOfTeam: false,
  badge: null,
};

const withScore = (bridge: FakeBridge, matchId: string) =>
  bridge.getHistory.mockImplementation((puuid, start) =>
    Promise.resolve({ ...sampleHistory(start, puuid), scores: [{ matchId, players: [score] }] }),
  );

describe("Récap", () => {
  it("vide hors partie, puis rempli par l'évènement, puis vidé", async () => {
    const bridge = setup();
    expect(await screen.findByText("Le récap s'affiche à la fin d'une partie.")).toBeInTheDocument();
    act(() => bridge.emitRecap(sampleRecap()));
    expect(screen.getByText("Victoire")).toBeInTheDocument();
    expect(screen.getByText("Classée solo/duo · 30:35")).toBeInTheDocument();
    expect(within(stat("Éliminations / morts / assistances")).getByText("8 / 2 / 11")).toBeInTheDocument();
    expect(within(stat("Éliminations / morts / assistances")).getByText("KDA 9,50")).toBeInTheDocument();
    expect(within(stat("Sbires")).getByText("6,3 par minute")).toBeInTheDocument();
    expect(within(stat("Or")).getByText(/13.250/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Objets" })).getAllByRole("listitem")).toHaveLength(2);
    act(() => bridge.emitRecap(null));
    expect(screen.getByText("Le récap s'affiche à la fin d'une partie.")).toBeInTheDocument();
  });

  it("en fin de partie sans chiffres, le dit sans inventer", async () => {
    setup(fakeBridge(null), { phase: "endOfGame" });
    expect(await screen.findByText("Les chiffres de la partie ne sont pas encore disponibles.")).toBeInTheDocument();
  });

  it("un chiffre absent reste un tiret, jamais zéro", async () => {
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap({ win: null, gold: null, cs: null, kills: null }));
    setup(bridge);
    expect(await screen.findByText("Résultat inconnu")).toBeInTheDocument();
    for (const label of ["Or", "Sbires", "Éliminations / morts / assistances"]) {
      expect(within(stat(label)).getByText("\u2014")).toBeInTheDocument();
    }
  });

  it("défaite en couleur neutre, partie annulée sans note", async () => {
    const bridge = setup();
    act(() => bridge.emitRecap(sampleRecap({ win: false })));
    expect(screen.getByText("Défaite")).not.toHaveClass("win");
    act(() => bridge.emitRecap(sampleRecap({ win: null, remake: true, gameId: 2 })));
    expect(screen.getByText("Partie annulée")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Note de la partie" })).not.toBeInTheDocument();
  });

  it("affiche la note de la partie retrouvée dans l'historique", async () => {
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_7000000001");
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    expect(await screen.findByText("3e de la partie")).toBeInTheDocument();
    expect(screen.getByText("78")).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledWith("Lavande", "EUW");
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
  });

  it("partie pas encore chez Riot : message, puis Réessayer", async () => {
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_17000000001"); // un autre id qui finit par les mêmes chiffres
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    expect(await screen.findByText(/La note n'est pas encore disponible/)).toBeInTheDocument();
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
    withScore(bridge, "EUW1_7000000001");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("78")).toBeInTheDocument();
  });
});
