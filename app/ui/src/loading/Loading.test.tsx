import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleLoadingScreen, sampleSettings } from "../fixtures";
import type { LoadingPlayer } from "../generated/LoadingPlayer";
import { fakeBridge } from "../testing";
import Settings from "../screens/Settings";
import { BridgeContext } from "../bridge";
import Loading from "./Loading";

const player = (over: Partial<LoadingPlayer> = {}): LoadingPlayer => ({
  puuid: "p1",
  riotId: { gameName: "Testeur", tagLine: "EUW" },
  championId: 103,
  teamId: 100,
  hidden: false,
  rankKnown: true,
  solo: { queue: "solo", tier: "GOLD", division: "II", lp: 40, wins: 50, losses: 40 },
  days3: { games: 4, wins: 3, analyzed: 4, complete: true },
  days30: { games: 57, wins: 9, analyzed: 16, complete: false },
  ...over,
});

const screenWith = (players: LoadingPlayer[], partial = false) => sampleLoadingScreen({ players, partial });

const setup = () => fakeBridge(null, sampleSettings());
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const row = (name: string) => screen.getByText(name).closest("li")!;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("écran de chargement", () => {
  it("écrit les victoires sur les parties analysées, jamais un taux, et marque l'incomplet", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockResolvedValue(screenWith([player()]));
    render(<Loading bridge={bridge} />);
    await tick();
    const li = row("Testeur");
    expect(li.textContent).toContain("9 victoires sur 16 analysées (57 parties)");
    expect(li.textContent).toContain("3 victoires sur 4 analysées (4 parties)");
    expect(within(li).getAllByText("incomplet")).toHaveLength(1);
    expect(li.textContent).not.toContain("%");
    expect(li.textContent).toContain("Or II");
    expect(li.textContent).toContain("40 PL");
  });

  it("accorde au singulier et annonce la fin du chargement", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockResolvedValue(screenWith([player({ days3: { games: 1, wins: 0, analyzed: 1, complete: true } })]));
    render(<Loading bridge={bridge} />);
    await tick();
    expect(row("Testeur").textContent).toContain("0 victoire sur 1 analysée (1 partie)");
    expect(screen.getByRole("status").textContent).toBe("Joueurs affichés.");
  });

  it("distingue non classé, rang non obtenu, bilan absent et période vide", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockResolvedValue(
      screenWith([
        player({ puuid: "a", riotId: { gameName: "Sans", tagLine: "EUW" }, solo: null }),
        player({
          puuid: "b",
          riotId: { gameName: "Inconnu", tagLine: "EUW" },
          rankKnown: false,
          solo: null,
          days3: null,
          days30: { games: 0, wins: 0, analyzed: 0, complete: true },
        }),
        player({
          puuid: "c",
          riotId: { gameName: "Coupe", tagLine: "EUW" },
          days3: { games: 3, wins: 0, analyzed: 0, complete: false },
          days30: { games: 100, wins: 51, analyzed: 100, complete: false },
        }),
      ]),
    );
    render(<Loading bridge={bridge} />);
    await tick();
    expect(row("Sans").textContent).toContain("Non classé");
    expect(row("Inconnu").textContent).toContain("Rang non obtenu");
    expect(row("Inconnu").textContent).toContain("non obtenu");
    expect(row("Inconnu").textContent).toContain("Aucune partie");
    expect(row("Coupe").textContent).toContain("3 parties, aucune analysée");
    expect(row("Coupe").textContent).toContain("51 victoires sur 100 analysées (au moins 100 parties)");
  });

  it("ne montre que le champion et le camp d'un joueur masqué", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockResolvedValue(
      screenWith([player(), player({ puuid: "", riotId: null, teamId: 200, hidden: true, rankKnown: false, solo: null, days3: null, days30: null })]),
    );
    render(<Loading bridge={bridge} />);
    await tick();
    const li = row("Joueur masqué");
    expect(li.textContent).not.toMatch(/Rang|victoire|jours|classé/i);
    expect(screen.getByRole("region", { name: "Équipe rouge" }).contains(li)).toBe(true);
  });

  it("cherche le joueur puis sa partie, et met son équipe en premier", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockImplementation(async (puuid) =>
      screenWith([
        player({ puuid: "x", teamId: 100, riotId: { gameName: "Autre", tagLine: "EUW" } }),
        player({ puuid, teamId: 200, riotId: { gameName: "Moi", tagLine: "EUW" } }),
      ]),
    );
    render(<Loading bridge={bridge} />);
    await tick();
    expect(bridge.getProfile).toHaveBeenCalledWith("Lavande", "EUW");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Votre équipe", "Équipe adverse"]);
    expect(row("Moi").textContent).toContain("Vous");
  });

  it("dit qu'une partie personnalisée n'est pas analysée, sans réessayer", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockResolvedValue(sampleLoadingScreen({ custom: true, players: [], partial: false, queueId: 0 }));
    render(<Loading bridge={bridge} />);
    await tick();
    expect(screen.getByText("Partie personnalisée : aucune analyse.")).toBeTruthy();
    await tick(120_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(1);
  });

  it("réessaie toutes les 20 s tant que la partie est introuvable, puis s'arrête avec un bouton", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockRejectedValue("not_found");
    render(<Loading bridge={bridge} />);
    await tick();
    expect(screen.getByRole("status").textContent).toContain("Recherche de la partie");
    await tick(19_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(1);
    await tick(1_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 10; i += 1) await tick(20_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(6);
    expect(screen.getByRole("status").textContent).toContain("Partie introuvable");
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await tick();
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(7);
  });

  it("redemande deux fois au plus des informations partielles et garde l'écran si l'essai échoue", async () => {
    const bridge = setup();
    bridge.getLoadingScreen
      .mockResolvedValueOnce(screenWith([player()], true))
      .mockRejectedValueOnce("timeout")
      .mockResolvedValue(screenWith([player()], true));
    render(<Loading bridge={bridge} />);
    await tick();
    expect(screen.getByText(/Certaines informations manquent/)).toBeTruthy();
    await tick(20_000);
    expect(row("Testeur")).toBeTruthy();
    for (let i = 0; i < 6; i += 1) await tick(20_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(3);
  });

  it("montre l'erreur du serveur et laisse réessayer", async () => {
    const bridge = setup();
    bridge.getProfile.mockRejectedValueOnce("unreachable");
    bridge.getLoadingScreen.mockResolvedValue(screenWith([player()]));
    render(<Loading bridge={bridge} />);
    await tick();
    expect(screen.getByRole("status").textContent).not.toBe("");
    await tick(60_000);
    expect(bridge.getLoadingScreen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await tick();
    expect(row("Testeur")).toBeTruthy();
  });

  it("s'arrête de réessayer une fois la fenêtre fermée", async () => {
    const bridge = setup();
    bridge.getLoadingScreen.mockRejectedValue("not_found");
    const view = render(<Loading bridge={bridge} />);
    await tick();
    view.unmount();
    await tick(100_000);
    expect(bridge.getLoadingScreen).toHaveBeenCalledTimes(1);
  });
});

describe("réglage de l'écran de chargement", () => {
  it("est désactivé par défaut et s'active", async () => {
    const bridge = fakeBridge(null, sampleSettings({ loadingScreenEnabled: false }));
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings />
      </BridgeContext.Provider>,
    );
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Overlay en jeu" }));
    const box = screen.getByRole("switch", { name: /Écran de chargement/ });
    expect((box as HTMLInputElement).checked ?? box.getAttribute("aria-checked")).toBeFalsy();
    fireEvent.click(box);
    await tick(2_000);
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ loadingScreenEnabled: true }));
  });
});
