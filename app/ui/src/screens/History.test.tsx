import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleHistory, sampleState, withScores } from "../fixtures";
import { fakeBridge, choose, optionsOf, openScreen } from "../testing";

async function openHistory(bridge = fakeBridge(sampleState())) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  await openScreen("Historique");
  return bridge;
}

const rows = () => screen.getAllByRole("button").filter((b) => b.classList.contains("match-sum"));

describe("Historique", () => {
  it("lists the last 20 games with result, KDA, CS and time", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    expect(bridge.getHistory).toHaveBeenCalledWith("puuid-me", 0, null);
    expect(rows()).toHaveLength(20);
    const first = rows()[0]!;
    expect(first).toHaveTextContent("Victoire");
    expect(first).toHaveTextContent("Solo/Duo");
    // L'heure sur la ligne, le jour en titre de groupe.
    expect(first.querySelector("time")).toHaveTextContent(/^\d{2}:\d{2}$/);
    expect(first.closest("section")!.querySelector("h2")).toHaveTextContent(/^(Aujourd['’]hui|Hier) \d+ V · \d+ D$/i);
    expect(first).toHaveTextContent("5,67 KDA");
    expect(first).toHaveTextContent("217 CS");
    // Défaite (2e partie) et partie annulée (7e) : pas de couleur rouge, style atténué.
    expect(rows()[1]).toHaveClass("loss");
    expect(rows()[6]).toHaveTextContent("Annulée");
  });

  it("shows the score and MVP badge on each row when the server sends scores", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve(withScores(sampleHistory(start, puuid))));
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    expect(rows()[0]).toHaveTextContent("MVP");
    expect(within(rows()[0]!).getByText("Note 60 sur 100")).toBeInTheDocument();
  });

  it("a second page that repeats a game does not duplicate its row or its score", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockImplementation((puuid, start) =>
      Promise.resolve(withScores({ ...sampleHistory(start === 0 ? 0 : 19, puuid), hasMore: start === 0 })),
    );
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(rows()).toHaveLength(28));
    expect(screen.getAllByText("MVP")).toHaveLength(2);
  });

  it("ouvre l'écran d'après-partie d'une partie et revient à la liste sans la recharger", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    expect(bridge.getMatchTimeline).not.toHaveBeenCalled();
    await userEvent.click(rows()[0]!);
    expect(screen.getByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Duel et détails" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copier en image" })).toBeInTheDocument();
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
    // Le focus suit dans le détail ; la flèche du haut ramène à la liste.
    expect(screen.getByRole("main")).toHaveFocus();
    // Fin d'un triple clic sur la ligne : le titre arrivé dessous n'est pas surligné.
    expect(fireEvent.mouseDown(screen.getByRole("main"), { detail: 3 })).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole("main"), { detail: 1 })).toBe(true);
    const calls = bridge.getHistory.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(rows()).toHaveLength(20);
    expect(bridge.getHistory.mock.calls.length).toBe(calls);
  });

  it("une partie ARAM garde le détail ordinaire", async () => {
    await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(rows().find((r) => r.textContent!.includes("ARAM"))!);
    expect(screen.getByRole("region", { name: "Résumé de la partie" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Duel et détails" })).not.toBeInTheDocument();
  });

  it("mission et moyenne ne regardent que la partie ouverte et celles d'avant", async () => {
    // Hors partie : pendant une sélection ou une partie, aucun conseil n'est montré.
    const bridge = fakeBridge({ ...sampleState(), phase: "lobby" });
    const page = sampleHistory(0, "puuid-me");
    const base = page.matches[0]!;
    // Les 6 plus récentes : 12 morts ; les précédentes : 2.
    const matches = Array.from({ length: 20 }, (_, i) => ({
      ...base,
      matchId: `EUW1_${900 - i}`,
      gameCreation: base.gameCreation - i * 3_600_000,
      participants: base.participants.map((p) => (p.puuid === "puuid-me" ? { ...p, deaths: i < 6 ? 12 : 2, cs: 400, kills: 20, assists: 20, controlWardsPlaced: 2, visionScore: 90 } : p)),
    }));
    bridge.getHistory.mockResolvedValue({ ...page, matches, hasMore: false });
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    await userEvent.click(rows()[0]!);
    expect(screen.getByText("Reste sous 7 morts")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    await userEvent.click(rows()[6]!);
    expect(screen.queryByText("Reste sous 7 morts")).not.toBeInTheDocument();
    expect(screen.getByText("au moment de cette partie")).toBeInTheDocument();
    expect(screen.getByText("moy. 2")).toBeInTheDocument();
  });

  it("aucun conseil pendant une partie en cours", async () => {
    await openHistory(fakeBridge({ ...sampleState(), phase: "inProgress" }));
    await screen.findAllByText("Victoire");
    await userEvent.click(rows()[0]!);
    expect(screen.getByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Ta prochaine mission" })).not.toBeInTheDocument();
  });

  it("une partie ancienne fait charger les parties qui la précèdent", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(rows()[19]!);
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenCalledWith("puuid-me", 20, null));
  });

  it("au retour, le focus revient sur la partie consultée", async () => {
    await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(rows()[3]!);
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(rows()[3]).toHaveFocus();
  });

  it("les flèches précédent / suivant suivent le détail", async () => {
    await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(rows()[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(rows()).toHaveLength(20);
    await userEvent.click(screen.getByRole("button", { name: "Écran suivant" }));
    expect(screen.getByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
  });

  it("« Charger plus » appends the next page until the end", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 20, null);
    expect(await screen.findAllByRole("listitem")).toHaveLength(28);
    expect(screen.queryByRole("button", { name: "Charger plus" })).toBeNull();
  });

  it("shows a French error with retry", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockRejectedValueOnce("rate_limited");
    await openHistory(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Trop de demandes");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findAllByText("Victoire")).not.toHaveLength(0);
  });

  it("a game newer than the ones shown goes on top, not at the bottom", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    const known = sampleHistory(0, "puuid-me");
    const newer = { ...known.matches[0]!, matchId: "EUW1_NEW", gameCreation: known.matches[0]!.gameCreation + 60_000 };
    bridge.getHistory.mockResolvedValueOnce({ puuid: "puuid-me", start: 20, matches: [newer], hasMore: false, scores: [], average: null });
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    await screen.findAllByRole("listitem");
    await vi.waitFor(() => expect(rows()).toHaveLength(21));
    expect(rows()[0]!.closest("li")).toHaveTextContent(/Victoire/);
    expect(screen.getAllByRole("listitem")[0]).toBe(rows()[0]!.closest("li"));
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 20, null);
  });

  it("follows the friend searched in Profil", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    // Plus de champ en double : la recherche du haut suffit.
    expect(screen.queryByLabelText("Riot ID d'un ami")).toBeNull();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Mira#0042{enter}");
    await openScreen("Historique");
    await screen.findByText("Mira#0042");
    expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-Mira", 0, null);
  });

  it("an empty history says so", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockResolvedValue({ ...sampleHistory(), matches: [], hasMore: false });
    await openHistory(bridge);
    expect(await screen.findByText("Aucune partie récente.")).toBeInTheDocument();
  });

  it("the queue filter is sent to the server and reloads from the start", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("File"), "solo");
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 0, 420));
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("File"), "all");
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 0, null));
  });

  it("result and champion filters narrow the loaded games without a new request", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    const calls = bridge.getHistory.mock.calls.length;
    const all = rows().length;
    choose(screen.getByLabelText("Résultat"), "loss");
    const losses = rows();
    expect(losses.length).toBeGreaterThan(0);
    expect(losses.length).toBeLessThan(all);
    for (const r of losses) expect(r).toHaveClass("loss");
    choose(screen.getByLabelText("Résultat"), "win");
    for (const r of rows()) expect(r).toHaveTextContent("Victoire");
    const options = optionsOf(screen.getByLabelText("Champion"));
    expect(options.length).toBeGreaterThan(1);
    choose(screen.getByLabelText("Champion"), options[1]!);
    expect(bridge.getHistory.mock.calls.length).toBe(calls);
  });

  it("filters on champion and result are reset when the queue changes", async () => {
    await openHistory();
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("Résultat"), "loss");
    const options = optionsOf(screen.getByLabelText("Champion"));
    choose(screen.getByLabelText("Champion"), options[1]!);
    choose(screen.getByLabelText("File"), "flex");
    await screen.findAllByText("Victoire");
    expect(screen.getByLabelText("Résultat")).toHaveAttribute("data-value", "all");
    expect(screen.getByLabelText("Champion")).toHaveAttribute("data-value", "");
  });

  it("les champions de la saison sont proposés sous leur vrai nom, même absents des parties chargées", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getCatalog.mockResolvedValue({ ...sampleCatalog(), championNames: { ...sampleCatalog().championNames, 36: "Dr. Mundo" } });
    bridge.getSeasonStats.mockResolvedValue({
      champions: [{ championId: 36, championName: "DrMundo", games: 9 }],
    } as never);
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    await vi.waitFor(() => expect(optionsOf(screen.getByLabelText("Champion")).map((o) => o.textContent)).toContain("Dr. Mundo"));
    const names = optionsOf(screen.getByLabelText("Champion")).map((o) => o.textContent);
    expect(names).not.toContain("DrMundo");
    choose(screen.getByLabelText("Champion"), "Dr. Mundo");
    expect(screen.getByText(/Aucune partie\. Charges-en plus/)).toBeInTheDocument();
  });

  it("« Normale » regroupe 400 et 430 : historique complet filtré côté écran", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("File"), "normal");
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenLastCalledWith("puuid-me", 0, null));
    for (const r of screen.queryAllByRole("button").filter((b) => b.classList.contains("match-sum"))) {
      expect(r).toHaveTextContent("Normale");
    }
  });

  it("« Normale » sans résultat parmi les parties chargées : invite à en charger plus", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockImplementation((puuid, start) =>
      Promise.resolve({ ...sampleHistory(start, puuid), matches: sampleHistory(start, puuid).matches.map((m) => ({ ...m, queueId: 420 })), hasMore: true }),
    );
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("File"), "normal");
    expect(await screen.findByText(/Aucune partie\. Charges-en plus/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Charger plus" })).toBeInTheDocument();
  });

  it("champion et résultat sont remis à zéro quand un autre joueur est affiché", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    choose(screen.getByLabelText("Résultat"), "loss");
    const options = optionsOf(screen.getByLabelText("Champion"));
    choose(screen.getByLabelText("Champion"), options[1]!);
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("Ami#EUW{Enter}");
    await openScreen("Historique");
    await vi.waitFor(() => expect(bridge.getProfile).toHaveBeenCalledWith("Ami", "EUW"));
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenCalledWith("puuid-Ami", 0, null));
    await vi.waitFor(() => expect(screen.getByLabelText("Résultat")).toHaveAttribute("data-value", "all"));
    expect(screen.getByLabelText("Champion")).toHaveAttribute("data-value", "");
  });

  it("un filtre changé à l'Accueil se retrouve dans l'Historique (et inversement)", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "ARAM" }));
    await openScreen("Historique");
    expect(await screen.findByLabelText("File")).toHaveAttribute("data-value", "aram");
    await vi.waitFor(() => expect(bridge.getHistory).toHaveBeenCalledWith("puuid-me", 0, 450));
    choose(screen.getByLabelText("File"), "flex");
    await openScreen("Accueil");
    expect(await screen.findByRole("button", { name: "Flex" })).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("hpl.filters")).toBe("flex");
  });
});

describe("Historique : la suite arrive en défilant", () => {
  let seen: (() => void)[] = [];
  beforeEach(() => {
    seen = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
        private fire = () => this.cb([{ isIntersecting: true }]);
        observe() {
          seen.push(this.fire);
        }
        // Comme le vrai : un observateur déconnecté ne prévient plus.
        disconnect() {
          seen = seen.filter((f) => f !== this.fire);
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Fin de liste à l'écran, pour le dernier observateur posé. */
  const scroll = () => act(() => seen.at(-1)?.());
  /** Des pages de 20 parties toutes différentes, sans fin. */
  const endless = () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(0, puuid);
      return Promise.resolve({ ...page, matches: page.matches.map((m) => ({ ...m, matchId: `${m.matchId}-${start}` })), hasMore: true });
    });
    return bridge;
  };
  const pages = (bridge: ReturnType<typeof endless>) => bridge.getHistory.mock.calls.map((c) => c[1]);

  it("charge la page suivante, une seule demande pour deux défilements", async () => {
    const bridge = endless();
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    bridge.getHistory.mockReturnValue(new Promise(() => {}));
    scroll();
    scroll();
    expect(pages(bridge)).toEqual([0, 20]);
  });

  it("s'arrête à 100 parties et laisse le bouton", async () => {
    const bridge = endless();
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    for (let loaded = 40; loaded <= 100; loaded += 20) {
      // L'observateur est reposé après le rendu de la page précédente.
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      scroll();
      await vi.waitFor(() => expect(rows()).toHaveLength(loaded));
    }
    scroll();
    expect(pages(bridge)).toEqual([0, 20, 40, 60, 80]);
    await userEvent.click(screen.getByRole("button", { name: "Charger plus" }));
    await vi.waitFor(() => expect(rows()).toHaveLength(120));
  });

  it("une erreur arrête le chargement automatique et montre Réessayer", async () => {
    const bridge = endless();
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    bridge.getHistory.mockRejectedValue("unreachable");
    scroll();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    scroll();
    expect(pages(bridge)).toEqual([0, 20]);
    bridge.getHistory.mockResolvedValue({ ...sampleHistory(), matches: [], hasMore: false });
    await userEvent.click(retry);
    expect(pages(bridge)).toEqual([0, 20, 20]);
  });
});

describe("Historique : clavier", () => {
  it("« Charger plus » garde le focus pendant le chargement et ne demande rien de plus", async () => {
    const bridge = await openHistory();
    await screen.findAllByText("Victoire");
    const button = screen.getByRole("button", { name: "Charger plus" });
    bridge.getHistory.mockReturnValue(new Promise(() => {}));
    await userEvent.click(button);
    const calls = bridge.getHistory.mock.calls.length;
    expect(button).toHaveAccessibleName("Chargement…");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    expect(bridge.getHistory.mock.calls.length).toBe(calls);
  });
});

describe("Historique filtré vide", () => {
  it("« Effacer les filtres » remet la liste", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      const matches = page.matches.map((m) => ({ ...m, remake: false, participants: m.participants.map((p) => (p.puuid === puuid ? { ...p, win: true } : p)) }));
      return Promise.resolve({ ...page, matches, hasMore: false });
    });
    await openHistory(bridge);
    await screen.findAllByText("Victoire");
    expect(screen.queryByRole("button", { name: "Effacer les filtres" })).toBeNull();
    choose(screen.getByRole("combobox", { name: "Résultat" }), "Défaites");
    expect(screen.getByText("Aucune partie.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(rows()).toHaveLength(20);
  });
});
