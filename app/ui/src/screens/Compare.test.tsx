import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleAverages, sampleCatalog, sampleDetails, sampleHistory, sampleProfile, sampleState, sampleStats, sampleTierlist } from "../fixtures";
import { fakeBridge, type FakeBridge, openScreen } from "../testing";

const mk = () => {
  const bridge = fakeBridge(sampleState({ phase: "idle", selection: null, stats: null }));
  bridge.getCatalog.mockResolvedValue({ ...sampleCatalog(), championNames: { 103: "Ahri", 61: "Orianna", 266: "Aatrox" } });
  bridge.getTierlist.mockResolvedValue(sampleTierlist());
  bridge.getChampionAverages.mockImplementation((id) => Promise.resolve(sampleAverages({ championId: id, csPerMin: id === 103 ? 8.1 : 7.2, games: id === 103 ? 900 : 500 })));
  return bridge;
};

async function open(bridge: FakeBridge = mk()) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await openScreen("Comparateur");
  await userEvent.click(screen.getByRole("button", { name: "Champions" }));
  return bridge;
}

const pick = async (slot: "A" | "B", name: string) => {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(`^Champion ${slot} :`) }));
  const dialog = screen.getByRole("dialog", { name: `Choisir le champion ${slot}` });
  await userEvent.click(await within(dialog).findByRole("button", { name: new RegExp(`^${name}`) }));
};

const row = async (table: string, label: string) => {
  const found = await screen.findByRole("table", { name: table });
  return (await within(found).findByRole("row", { name: new RegExp(`^${label}`) })) as HTMLElement;
};

beforeEach(() => sessionStorage.clear());

describe("Comparateur de champions", () => {
  it("ne demande rien tant que les deux champions ne sont pas choisis", async () => {
    const bridge = await open();
    await pick("A", "Ahri");
    expect(bridge.getChampionAverages).not.toHaveBeenCalled();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("Entrée choisit le premier champion et ferme la liste, sans la rouvrir", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: /^Champion A :/ }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Rechercher un champion" }), "ahri{Enter}");
    expect(screen.getByRole("button", { name: "Champion A : Ahri" })).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("met les chiffres des deux champions côte à côte, avec leur échantillon", async () => {
    await open();
    await pick("A", "Ahri");
    await pick("B", "Orianna");
    const wr = await row("Chiffres du patch", "Winrate");
    expect(wr).toHaveTextContent("54,0 %");
    expect(wr).toHaveTextContent("51,0 %");
    expect(await row("Chiffres du patch", "Parties")).toHaveTextContent("900500");
    const cs = await row("Moyennes par partie", "CS / min");
    expect(cs).toHaveTextContent("8,1");
    expect(cs).toHaveTextContent("7,2");
    // Le meilleur est dit en toutes lettres, pas seulement par la couleur.
    expect(within(cs).getByText("(meilleur)").closest("td")).toHaveTextContent("8,1");
  });

  it("un champion sans donnée affiche un tiret, sans inventer de chiffre", async () => {
    await open();
    await pick("A", "Ahri");
    await pick("B", "Aatrox");
    const wr = await row("Chiffres du patch", "Winrate");
    expect(wr).toHaveTextContent("54,0 %");
    expect(wr).toHaveTextContent("50,0 %");
    expect(within(wr).queryByText("—")).not.toBeInTheDocument();
  });

  it("donne le face-à-face de voie quand les deux jouent la même", async () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockResolvedValue({ championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null, games: 900, matchups: [{ opponentId: 61, games: 120, winRate: 0.53 }], best: [], worst: [] });
    await open(bridge);
    await pick("A", "Ahri");
    await pick("B", "Orianna");
    expect(await screen.findByText(/Face à face en Mid : Ahri gagne 53,0 % de ses duels contre Orianna \(120 parties\)/)).toBeInTheDocument();
  });

  it("la rune clé et le core portent leurs propres chiffres, pas ceux du build", async () => {
    const bridge = mk();
    const s = sampleStats();
    const rated = { games: 1612, winRate: 0.558 };
    const stats = { ...s, runes: { ...s.runes, ...rated }, coreItems: { ...s.coreItems, ...rated } };
    bridge.getChampionStats.mockImplementation((id) =>
      Promise.resolve({ ...stats, championId: id, coreVariants: id === 103 ? [{ value: [...s.coreItems.value].reverse(), games: 974, winRate: 0.534 }] : [] }),
    );
    bridge.getChampionDetails.mockResolvedValue(sampleDetails({ primaryPerks: [{ value: s.runes.value.perkIds[0]!, games: 3723, winRate: 0.499 }] }));
    await open(bridge);
    await pick("A", "Ahri");
    await pick("B", "Orianna");
    const rune = await screen.findByRole("row", { name: /^Rune clé/ });
    await waitFor(() => expect(rune).toHaveTextContent(/49,9\s%/));
    expect(rune).not.toHaveTextContent(/55,8/);
    const core = screen.getByRole("row", { name: /^Objets clés/ });
    expect(core).toHaveTextContent(/53,4\s%/);
    // Un ancien serveur sans la suite : pas de chiffre plutôt que celui d'un autre groupe.
    expect(core).not.toHaveTextContent(/55,8/);
  });

  it("garde les choix quand on revient sur l'écran", async () => {
    await open();
    await pick("A", "Ahri");
    await userEvent.click(screen.getByRole("button", { name: "Matchups" }));
    expect(screen.getByRole("main", { name: "Matchups" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Matchups" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Champions" }));
    expect(screen.getByRole("button", { name: "Champion A : Ahri" })).toBeInTheDocument();
  });
});

const players = () => userEvent.click(screen.getByRole("button", { name: "Joueurs" }));

async function compare(other: string) {
  await players();
  const b = screen.getByRole("combobox", { name: "Joueur B" });
  await userEvent.type(b, other);
  await userEvent.click(screen.getByRole("button", { name: "Comparer" }));
}

describe("Comparateur de joueurs", () => {
  it("préremplit mon Riot ID et ne demande aucun profil avant « Comparer »", async () => {
    const bridge = await open();
    await players();
    expect(await screen.findByDisplayValue("Lavande#EUW")).toBeInTheDocument();
    expect(bridge.getProfile.mock.calls.filter(([n]) => n !== "Lavande")).toEqual([]);
  });

  it("affiche les deux rangs et les parties jouées ensemble, alliées ou face à face", async () => {
    const bridge = mk();
    // Deux parties communes : une alliée, une face à face ; l'autre joueur est « puuid-Mira ».
    bridge.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      const me = sampleProfile().puuid;
      const shared = sampleHistory(0, me).matches.slice(0, 2).map((m, n) => {
        const mine = m.participants.find((p) => p.puuid === me)!;
        const other = m.participants.find((p) => p.puuid !== me && (n === 0 ? p.teamId === mine.teamId : p.teamId !== mine.teamId))!;
        return { ...m, remake: false, participants: m.participants.map((p) => (p === other ? { ...p, puuid: "puuid-Mira", gameName: "Mira", tagLine: "EUW" } : p)) };
      });
      return Promise.resolve({ ...page, matches: shared, hasMore: false });
    });
    await open(bridge);
    await compare("Mira#EUW");
    const ally = await screen.findByRole("group", { name: "Dans la même équipe" });
    expect(ally).toHaveTextContent(/1 partie/);
    expect(await screen.findByRole("group", { name: "L'un contre l'autre" })).toHaveTextContent(/1 partie/);
    expect(await row("Classement", "Solo/duo")).toHaveTextContent("Émeraude II");
    expect(bridge.getProfile).toHaveBeenCalledWith("Mira", "EUW");
    // Les autres joueurs des parties ne sont jamais nommés.
    expect(screen.queryByText(/Kestrel/)).not.toBeInTheDocument();
  });

  it("charge les parties plus anciennes des deux joueurs, à la demande seulement", async () => {
    const bridge = await open();
    await compare("Mira#EUW");
    const more = await screen.findByRole("button", { name: "Charger plus" });
    // L'Accueil, ouvert avant, a pu charger ses propres pages.
    bridge.getHistory.mockClear();
    await userEvent.click(more);
    expect(bridge.getHistory.mock.calls.filter(([, start]) => start > 0).map(([p, s]) => [p, s])).toEqual([
      [sampleProfile().puuid, 20],
      ["puuid-Mira", 20],
    ]);
  });

  it("dit quand aucune partie commune n'est dans les parties chargées", async () => {
    await open();
    await compare("Mira#EUW");
    expect(await screen.findByText("Aucune partie ensemble.")).toBeInTheDocument();
  });

  it("refuse un Riot ID mal écrit et le même joueur deux fois", async () => {
    const bridge = await open();
    await compare("Mira");
    expect(screen.getByRole("alert")).toHaveTextContent("Écris les deux Riot ID au format Nom#TAG.");
    await userEvent.clear(screen.getByRole("combobox", { name: "Joueur B" }));
    await compare("lavande#euw");
    expect(screen.getByRole("alert")).toHaveTextContent("Choisis deux joueurs différents.");
    expect(bridge.getProfile.mock.calls.filter(([n]) => n.toLowerCase() === "mira")).toEqual([]);
  });

  it("un joueur introuvable n'empêche pas de corriger", async () => {
    const bridge = mk();
    bridge.getProfile.mockImplementation((n) => (n === "Lavande" ? Promise.resolve(sampleProfile()) : Promise.reject("not_found")));
    await open(bridge);
    await compare("Fantome#EUW");
    expect(await screen.findByRole("alert")).toHaveTextContent("Fantome#EUW");
    expect(screen.getByRole("combobox", { name: "Joueur B" })).toBeInTheDocument();
  });
});
