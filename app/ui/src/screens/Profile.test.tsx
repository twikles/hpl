import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import LpChart from "../components/profile/LpChart";
import { sampleHistory, sampleLp, sampleProfile, sampleState, withScores } from "../fixtures";
import { fakeBridge, sampleAccount, openScreen, openMyProfile } from "../testing";

function renderApp(bridge = fakeBridge(sampleState({ phase: "idle" })), initialTab: "home" | "profile" = "home") {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

/** La recherche du haut (Ctrl K), seule façon de chercher un joueur. */
async function searchPlayer(riotId: string) {
  await userEvent.keyboard("{Control>}k{/Control}");
  await userEvent.keyboard(`${riotId}{enter}`);
}

async function openPlayer(bridge = fakeBridge(sampleState({ phase: "idle" }))) {
  // La page de recherche, sans joueur choisi (on y revient en changeant de compte).
  renderApp(bridge, "profile");
  // La carte du compte a lu mon rang : la suite ne vise que le joueur saisi.
  await screen.findByRole("button", { name: /Lavande.*64 LP/, expanded: false });
  return bridge;
}

describe("Accueil : mon profil", () => {
  it("shows my identity, rank and champions", async () => {
    const bridge = renderApp();
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledWith("Lavande", "EUW");
    expect(screen.getByText(/Niveau 312 · Client League/)).toBeInTheDocument();
    const solo = screen.getByRole("region", { name: "Solo/duo" });
    expect(within(solo).getByText("Émeraude II")).toBeInTheDocument();
    expect(solo).toHaveTextContent("64 LP");
    expect(solo).toHaveTextContent("58 V 49 D");
    expect(await screen.findByRole("list", { name: "Performance par champion" })).toHaveTextContent("Ahri");
  });

  it("shows skeletons while loading", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getProfile.mockImplementation(() => new Promise(() => {}));
    renderApp(bridge);
    expect(await screen.findByText("Chargement du profil…")).toBeInTheDocument();
  });

  it("an unranked queue says so", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getProfile.mockResolvedValue(sampleProfile({ solo: null }));
    renderApp(bridge);
    expect(await screen.findByRole("region", { name: "Solo/duo : non classé" })).toHaveTextContent("Non classé");
  });

  it("uses the linked account even when the client is closed", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.listAccounts.mockResolvedValue({
      accounts: [sampleAccount("Lavande", { origin: "manual" })],
      active: { gameName: "Lavande", tagLine: "EUW" },
    });
    renderApp(bridge);
    expect(await screen.findByText(/Niveau 312 · Mon Riot ID/)).toBeInTheDocument();
  });

  it("without any account, points to the client or the account list", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "disconnected", phase: "idle", selection: null }));
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    renderApp(bridge);
    expect(await screen.findByText(/Ouvre League ou saisis un Riot ID/)).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByLabelText("Mon Riot ID")).toBeInTheDocument();
  });

  it("the Player screen shows the full profile of a searched player", async () => {
    const bridge = renderApp();
    await screen.findByRole("heading", { name: /Lavande/ });
    await openMyProfile();
    await searchPlayer("Mira Belle#0042");
    expect(await screen.findByRole("heading", { name: /Mira Belle/ })).toBeInTheDocument();
    for (const name of ["Solo/duo", "Flexible", "Courbe de LP"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
    expect(await screen.findByRole("img", { name: /Courbe de LP : de Platine I 62 LP à Émeraude II 64 LP/ })).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Mira Belle", "0042");
  });
});

describe("Joueur : recherche", () => {
  it("keeps one view button, Champions, which a second click leaves", async () => {
    await openPlayer();
    await searchPlayer("Mira Belle#0042");
    await screen.findByRole("heading", { name: /Mira Belle/ });
    // La recherche s'efface : ses puces portent aussi le nom « Champions ».
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Aperçu" })).toBeNull();
    const champions = screen.getByRole("button", { name: "Champions" });
    await userEvent.click(champions);
    expect(champions).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(champions);
    expect(champions).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("region", { name: "Solo/duo" })).toBeInTheDocument();
  });

  it("opens on a search prompt, not on my profile", async () => {
    await openPlayer();
    expect(await screen.findByText(/Cherche un joueur \(Ctrl K\)/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Solo/duo" })).toBeNull();
  });

  it("has no search field of its own: the top search opens a friend, then back to my profile", async () => {
    const bridge = await openPlayer();
    await screen.findByText(/Cherche un joueur \(Ctrl K\)/);
    expect(screen.queryByRole("button", { name: "Voir le profil" })).toBeNull();
    expect(screen.queryByPlaceholderText(/Riot ID d'un ami/)).toBeNull();
    await searchPlayer("Mira Belle#0042");
    expect(await screen.findByRole("heading", { name: /Mira Belle/ })).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Mira Belle", "0042");
    expect(screen.getByText(/Profil d'un ami/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "← Mon profil" }));
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accueil", current: "page" })).toBeInTheDocument();
  });

  it("an unknown friend shows a French error and can be retried", async () => {
    const bridge = await openPlayer();
    bridge.getProfile.mockRejectedValueOnce("not_found");
    await searchPlayer("Personne#EUW");
    expect(await screen.findByRole("alert")).toHaveTextContent("Joueur introuvable.");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("heading", { name: /Personne/ })).toBeInTheDocument();
  });

  it("leaving a friend for the Home tab shows my profile again", async () => {
    await openPlayer();
    await searchPlayer("Mira Belle#0042");
    await screen.findByRole("heading", { name: /Mira Belle/ });
    await openScreen("Accueil");
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
  });
});

describe("courbe de LP", () => {
  it("needs two snapshots", () => {
    const one = sampleLp().points.slice(0, 1);
    render(<LpChart points={one} />);
    expect(screen.getByText(/Un seul relevé/)).toBeInTheDocument();
  });

  it("shows the LP gained, losses in muted style", () => {
    const pts = sampleLp().points;
    const { rerender } = render(<LpChart points={pts} />);
    expect(screen.getByText("+302 LP")).not.toHaveClass("down");
    rerender(<LpChart points={[...pts].reverse().map((p, i) => ({ ...p, at: i }))} />);
    expect(screen.getByText("−302 LP")).toHaveClass("down");
  });
});

describe("profil d'un joueur : disposition", () => {
  const open = async (bridge = fakeBridge(sampleState({ phase: "idle" }))) => {
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve(withScores(sampleHistory(start, puuid))));
    await openPlayer(bridge);
    await searchPlayer("Mira Belle#0042");
    await screen.findByRole("heading", { name: /Mira Belle/ });
    return bridge;
  };

  it("carte avec indicateurs, historique, records, joué avec et voies", async () => {
    await open();
    expect(await within(await screen.findByRole("region", { name: "Joueur" })).findByText("KDA")).toBeInTheDocument();
    const games = screen.getByRole("list", { name: "Parties" });
    expect(within(games).getAllByRole("listitem").length).toBe(20);
    for (const name of ["Records", "Joué avec", "Performance par champion", "Courbe de LP"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
  });

  it("charger plus ajoute les parties plus anciennes", async () => {
    const bridge = await open();
    await userEvent.click(await screen.findByRole("button", { name: "Charger plus" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Parties" })).getAllByRole("listitem").length).toBe(28));
    expect(bridge.getHistory).toHaveBeenLastCalledWith(expect.any(String), 20, null);
    expect(screen.queryByRole("button", { name: "Charger plus" })).toBeNull();
  });

  it("une partie ouvre son détail, et Précédent ramène au profil", async () => {
    await open();
    const games = await screen.findByRole("list", { name: "Parties" });
    await userEvent.click(within(games).getAllByRole("button")[0]!);
    expect(await screen.findByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(await screen.findByRole("heading", { name: /Mira Belle/ })).toBeInTheDocument();
  });

  it("onglet Champions : total puis champions, sans import de saison déclenché", async () => {
    const bridge = await open();
    await screen.findByRole("list", { name: "Parties" });
    bridge.requestSeasonImport.mockClear();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Champions" }));
    const table = await screen.findByRole("table", { name: "Champions joués" });
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Tous les champions");
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(2);
    expect(bridge.requestSeasonImport).not.toHaveBeenCalled();
    // Suivre le joueur et ma note sur lui restent sous le tableau.
    expect(screen.getByRole("button", { name: /^Suivre / })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ajouter une note sur / })).toBeInTheDocument();
  });
});

describe("Joueur : bannière haute et lignes de parties", () => {
  it("dit sur quelles saisons portent les moyennes", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    const games = sampleHistory(0, "puuid-me", Date.parse("2026-01-02T12:00:00Z"));
    bridge.getHistory.mockImplementation((puuid) => Promise.resolve(sampleHistory(0, puuid, Date.parse("2026-01-02T12:00:00Z"))));
    expect(games.matches.length).toBeGreaterThan(1);
    await openPlayer(bridge);
    await searchPlayer("Mira Belle#0042");
    expect(await screen.findByText(/dernières parties · Saisons 2025 et 2026/)).toBeInTheDocument();
  });

  it("donne la durée et le ratio KDA de chaque partie", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve(withScores(sampleHistory(start, puuid))));
    await openPlayer(bridge);
    await searchPlayer("Mira Belle#0042");
    const list = await screen.findByRole("list", { name: "Parties" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const pace = row.querySelector<HTMLElement>(".mt-kda")!;
      expect(pace.querySelector("small")?.textContent).toMatch(/(KDA|Parfait)/);
      // La durée et les CS sont lus, et montrés au survol.
      expect(pace.querySelector(".sr-only:last-child")!.textContent!.trim()).toBe(pace.dataset.tip);
      // Partie annulée : pas de rythme à la minute.
      expect(pace.dataset.tip).toMatch(row.querySelector(".mt.remake") ? /^\d+:\d{2} · \d+ CS$/ : /^\d+:\d{2} · \d+ CS · .*\/min$/);
    }
    // La distinction de la note est la même que dans l'Historique.
    expect(within(list).getAllByText("MVP").length).toBeGreaterThan(0);
  });
});

describe("Profil : libellé des écarts", () => {
  const few = (n: number) => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve({ ...page, matches: page.matches.slice(0, n), hasMore: false });
    });
    return bridge;
  };

  it("ne parle pas de moyenne quand aucune mesure n'a d'écart", async () => {
    await openPlayer(few(6));
    await searchPlayer("Mira#EUW");
    await within(await screen.findByRole("region", { name: "Joueur" })).findByText("KDA");
    expect(screen.queryByText(/.+ dernières, vs les .+ d'avant/)).toBeNull();
  });

  it("le montre dès qu'un écart est affiché", async () => {
    await openPlayer(few(27));
    await searchPlayer("Mira#EUW");
    expect((await screen.findAllByText(/.+ dernières, vs les .+ d'avant/)).length).toBeGreaterThan(0);
  });
});

describe("profil sans joueur cherché", () => {
  it("sans Riot ID, propose les Réglages", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle", lcu: "disconnected" }));
    bridge.getMyRiotId.mockResolvedValue(null);
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    renderApp(bridge, "profile");
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByRole("main", { name: "Réglages" })).toBeInTheDocument();
  });

  it("avec mon compte, ne propose rien de plus", async () => {
    renderApp(undefined, "profile");
    await screen.findByText(/Cherche un joueur \(Ctrl K\)/);
    expect(screen.queryByRole("button", { name: "Ouvrir les Réglages" })).toBeNull();
  });
});
