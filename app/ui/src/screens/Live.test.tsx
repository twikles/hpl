import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleLiveDetails, sampleLiveGame, sampleState } from "../fixtures";
import type { LiveGame } from "../generated/LiveGame";
import { fakeBridge, type FakeBridge } from "../testing";
import { REFRESH_MS } from "./Live";

const mk = () => {
  const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  b.getLiveGame.mockResolvedValue(sampleLiveGame());
  b.getLivePlayers.mockResolvedValue(sampleLiveDetails());
  return b;
};

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "En cours" }));
}

afterEach(() => vi.useRealTimers());

describe("Partie en cours", () => {
  it("deux équipes, champions, sorts, rang et maîtrise, bans", async () => {
    const bridge = mk();
    await open(bridge);
    const blue = await screen.findByRole("region", { name: "Ton équipe" });
    expect(bridge.getLiveGame).toHaveBeenCalledWith("puuid-me");
    expect(within(blue).getAllByRole("listitem")).toHaveLength(5);
    expect(within(blue).getByText(/Émeraude II · 42 LP/)).toBeInTheDocument();
    expect(within(blue).getAllByText(/maîtrise 7 \(123\s456 pts\)/).length).toBeGreaterThan(0);
    expect(within(blue).getByText(/Bannis : Aatrox/)).toBeInTheDocument();
    const red = screen.getByRole("region", { name: "En face" });
    expect(within(red).getByText(/Bannis : Lee Sin/)).toBeInTheDocument();
    expect(screen.getByText(/12:05/)).toBeInTheDocument();
  });

  it("bot sans rang, joueur masqué, joueur non classé", async () => {
    await open(mk());
    const red = await screen.findByRole("region", { name: "En face" });
    expect(within(red).getByText("Bot")).toBeInTheDocument();
    expect(within(red).getByText("Joueur masqué")).toBeInTheDocument();
    const blue = screen.getByRole("region", { name: "Ton équipe" });
    expect(within(blue).getByText(/Non classé/)).toBeInTheDocument();
  });

  it("détails partiels ou indisponibles : mention « informations incomplètes »", async () => {
    const bridge = mk();
    bridge.getLivePlayers.mockResolvedValue(sampleLiveDetails({ partial: true }));
    await open(bridge);
    expect(await screen.findByText(/Informations incomplètes/)).toBeInTheDocument();
  });

  it("détails en erreur : la partie s'affiche quand même, avec la mention", async () => {
    const bridge = mk();
    bridge.getLivePlayers.mockRejectedValue("rate_limited");
    await open(bridge);
    expect(await screen.findByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByText(/Informations incomplètes/)).toBeInTheDocument();
  });

  it("pas en partie (not_found) : message calme, pas d'alerte", async () => {
    const bridge = mk();
    bridge.getLiveGame.mockRejectedValue("not_found");
    await open(bridge);
    expect(await screen.findByText(/n'est pas en partie/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("serveur injoignable : alerte", async () => {
    const bridge = mk();
    bridge.getLiveGame.mockRejectedValue("unreachable");
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
  });

  it("actualisation manuelle", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    await vi.waitFor(() => expect(bridge.getLiveGame).toHaveBeenCalledTimes(2));
  });

  it("clic sur un joueur : écran Joueur avec ce Riot ID", async () => {
    const bridge = mk();
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir le profil de Joueur0#EUW" }));
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Joueur0", "EUW");
  });

  it("réponse tardive d'une actualisation précédente ignorée", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    let late!: (g: LiveGame) => void;
    bridge.getLiveGame.mockImplementationOnce(() => new Promise<LiveGame>((r) => (late = r)));
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    bridge.getLiveGame.mockResolvedValueOnce(sampleLiveGame({ lengthS: 900 }));
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    expect(await screen.findByText(/15:00/)).toBeInTheDocument();
    await act(async () => late(sampleLiveGame({ lengthS: 60 })));
    expect(screen.queryByText(/1:00$/)).not.toBeInTheDocument();
    expect(screen.getByText(/15:00/)).toBeInTheDocument();
  });

  it("actualisation automatique toutes les 30 s, seulement si l'écran est visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    const n = bridge.getLiveGame.mock.calls.length;
    // Page cachée : le tic n'appelle rien.
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    expect(bridge.getLiveGame.mock.calls.length).toBe(n);
    vis.mockReturnValue("visible");
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    expect(bridge.getLiveGame.mock.calls.length).toBe(n + 1);
    vis.mockRestore();
  });

  it("fenêtre cachée par la coque : aucune actualisation tant qu'elle n'est pas réaffichée", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    const n = bridge.getLiveGame.mock.calls.length;
    act(() => bridge.emitVisible(false));
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS * 3));
    expect(bridge.getLiveGame.mock.calls.length).toBe(n);
    act(() => bridge.emitVisible(true));
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    expect(bridge.getLiveGame.mock.calls.length).toBe(n + 1);
  });

  it("arrête l'actualisation en quittant l'écran", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    await userEvent.click(screen.getByRole("button", { name: "Tableau de bord" }));
    const n = bridge.getLiveGame.mock.calls.length;
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS * 3));
    expect(bridge.getLiveGame.mock.calls.length).toBe(n);
  });

  it("rang des bots absent ; bans sans champion (id 0) écartés", async () => {
    await open(mk());
    const red = await screen.findByRole("region", { name: "En face" });
    const bot = within(red).getByText("Bot").closest("li")!;
    expect(bot.querySelector(".live-rank")).toBeNull();
    const blue = screen.getByRole("region", { name: "Ton équipe" });
    // Un ban à 0 (pas de ban) ne laisse ni « #0 » ni virgule orpheline.
    expect(blue.querySelector(".live-bans")).toHaveTextContent(/^Bannis : Aatrox$/);
  });

  it("détails partiels : rang vide plutôt que « Non classé » ; réponse complète sans rang : « Non classé »", async () => {
    const bridge = mk();
    const full = sampleLiveDetails();
    bridge.getLivePlayers.mockResolvedValue({ ...full, partial: true, players: full.players.map((p, i) => (i === 3 ? { ...p, solo: null } : p)) });
    await open(bridge);
    const blue = await screen.findByRole("region", { name: "Ton équipe" });
    expect(within(blue).queryByText(/Non classé/)).not.toBeInTheDocument();
    // Comme la maquette : emplacement vide plutôt qu'un tiret.
    expect(blue.querySelectorAll(".lv-rank")[3]!.textContent!.trim()).toBe("");
  });

  it("détails indisponibles : rang vide pour tous, jamais « Non classé »", async () => {
    const bridge = mk();
    bridge.getLivePlayers.mockRejectedValue("server");
    await open(bridge);
    const blue = await screen.findByRole("region", { name: "Ton équipe" });
    expect(within(blue).queryByText(/Non classé/)).not.toBeInTheDocument();
  });

  it("actualisation automatique en échec : la partie reste, avec une mention, sans alerte", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    bridge.getLiveGame.mockRejectedValue("unreachable");
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    expect(await screen.findByText(/Actualisation impossible/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Une réussite efface la mention.
    bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    await vi.waitFor(() => expect(screen.queryByText(/Actualisation impossible/)).not.toBeInTheDocument());
  });

  it("partie terminée pendant l'actualisation automatique : retour au message calme", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    bridge.getLiveGame.mockRejectedValue("not_found");
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    expect(await screen.findByText(/n'est pas en partie/)).toBeInTheDocument();
  });
});
