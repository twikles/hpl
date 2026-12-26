import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleState, sampleTierlist } from "../fixtures";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import { fakeBridge, type FakeBridge, openScreen } from "../testing";

const response = (over: Partial<MatchupsResponse> = {}): MatchupsResponse => ({
  championId: 103,
  role: "mid",
  patch: "26.24",
  fromPreviousPatch: false,
  bracket: "EMERALD",
  bracketMax: null,
  games: 4200,
  matchups: [
    { opponentId: 222, games: 310, winRate: 0.56 },
    { opponentId: 412, games: 90, winRate: 0.44 },
  ],
  best: [{ opponentId: 222, games: 310, winRate: 0.56 }],
  worst: [{ opponentId: 412, games: 90, winRate: 0.44 }],
  ...over,
}) as MatchupsResponse;

const mk = () => {
  const bridge = fakeBridge(sampleState({ phase: "idle", selection: null, stats: null }));
  bridge.getCatalog.mockResolvedValue({ ...sampleCatalog(), championNames: { 103: "Ahri", 222: "Jinx", 412: "Thresh", 266: "Aatrox" } });
  bridge.getChampionMatchups.mockResolvedValue(response());
  // Sans tier list, pas de duels fréquents : les appels comptés restent ceux du duel choisi.
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] }));
  return bridge;
};

async function open(bridge: FakeBridge = mk()) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await openScreen("Comparateur");
  return bridge;
}

const pick = async (slot: "Champion" | "Adversaire", name: string) => {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${slot} :`) }));
  const dialog = screen.getByRole("dialog", { name: `Choisir : ${slot.toLowerCase()}` });
  await userEvent.click(await within(dialog).findByRole("button", { name: new RegExp(`^${name}`) }));
};

describe("Matchups", () => {
  it("deux cases vides au départ, rien n'est demandé", async () => {
    const bridge = await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Comparateur");
    expect(screen.getByRole("button", { name: "Champion : à choisir" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adversaire : à choisir" })).toBeInTheDocument();
    expect(bridge.getChampionMatchups).not.toHaveBeenCalled();
  });

  it("le duel affiché reste quand on passe par une autre vue du Comparateur", async () => {
    await open();
    await pick("Champion", "Ahri");
    await pick("Adversaire", "Jinx");
    await userEvent.click(screen.getByRole("button", { name: "Joueurs" }));
    expect(screen.getByRole("main", { name: "Comparateur" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Matchups" }));
    expect(screen.getByRole("button", { name: "Champion : Ahri" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adversaire : Jinx" })).toBeInTheDocument();
  });

  it("liste cherchable, Échap la ferme", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Champion : à choisir" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("searchbox")).toHaveFocus();
    await userEvent.type(within(dialog).getByRole("searchbox"), "aat");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    // La fenêtre sort en fondu avant de partir.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Champion : à choisir" })).toHaveFocus();
  });

  it("duel : les deux taux, l'échantillon, le patch ; puces vers les adversaires connus", async () => {
    const bridge = await open();
    await pick("Champion", "Ahri");
    expect(bridge.getChampionMatchups).toHaveBeenLastCalledWith(103, null, sampleState().bracket, null, true);
    const chips = await screen.findByRole("list", { name: "Duels connus" });
    await userEvent.click(within(chips).getByRole("button", { name: /Jinx/ }));
    const duel = screen.getByRole("region", { name: "Ahri contre Jinx" });
    expect(duel).toHaveTextContent("56,0 %");
    expect(duel).toHaveTextContent("44,0 %");
    expect(duel).toHaveTextContent("310 parties");
    expect(duel).toHaveTextContent("26.24");
  });

  it("duel sans assez de parties : aucun chiffre inventé", async () => {
    await open();
    await pick("Champion", "Ahri");
    await pick("Adversaire", "Aatrox");
    const duel = await screen.findByRole("region", { name: "Ahri contre Aatrox" });
    expect(duel).toHaveTextContent("Pas assez de parties");
    expect(duel).not.toHaveTextContent("%");
  });

  it("changer de voie redemande les duels", async () => {
    const bridge = await open();
    await pick("Champion", "Ahri");
    await screen.findByRole("list", { name: "Duels connus" });
    await userEvent.click(screen.getByRole("button", { name: "Top" }));
    expect(bridge.getChampionMatchups).toHaveBeenLastCalledWith(103, "top", sampleState().bracket, null, true);
  });

  it("aucune donnée pour ce champion", async () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockRejectedValue("not_found");
    await open(bridge);
    await pick("Champion", "Ahri");
    expect(await screen.findByText(/Aucun duel/)).toBeInTheDocument();
  });

  it("chargement : squelette et état annoncé", async () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockReturnValue(new Promise<MatchupsResponse>(() => {}));
    await open(bridge);
    await pick("Champion", "Ahri");
    expect(screen.getByRole("status")).toHaveTextContent("Lecture des duels");
    expect(document.querySelector(".mu-loading .skel")).not.toBeNull();
  });

  it("serveur en erreur : on le dit et on peut réessayer", async () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockRejectedValueOnce("unreachable");
    await open(bridge);
    await pick("Champion", "Ahri");
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de lire les duels");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("list", { name: "Duels connus" })).toBeInTheDocument();
  });

  it("serveur en erreur avant tout choix : les suggestions le disent et on peut réessayer", async () => {
    const bridge = mk();
    bridge.getTierlist.mockRejectedValueOnce("unreachable");
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de lire les duels");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(bridge.getTierlist).toHaveBeenCalledTimes(2);
  });

  it("catalogue absent : la liste l'explique", async () => {
    const bridge = mk();
    bridge.getCatalog.mockResolvedValue({ ...sampleCatalog(), championNames: {} });
    await open(bridge);
    await userEvent.click(screen.getByRole("button", { name: "Champion : à choisir" }));
    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("pas encore chargée");
  });

  it("depuis la recherche : le bouton Matchups ouvre la page avec le champion", async () => {
    const bridge = mk();
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("ahr");
    await userEvent.click(await screen.findByText("Matchups", { selector: ".palette-matchups" }));
    expect(await screen.findByRole("button", { name: "Champion : Ahri" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard("thr");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(await screen.findByRole("button", { name: "Champion : Thresh" })).toBeInTheDocument();
  });
});

describe("Matchups : champion sans duel", () => {
  it("propose des duels qui ont des données au lieu de s'arrêter là", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist());
    bridge.getChampionMatchups.mockImplementation((id) => Promise.resolve(id === 266 ? response({ championId: 266, matchups: [], best: [], worst: [] }) : response()));
    await open(bridge);
    await userEvent.click(screen.getByRole("button", { name: "Champion : à choisir" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Aatrox" }));
    expect(await screen.findByText(/\d+ parties, aucun adversaire n'atteint 50\./)).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Duels fréquents" })).toBeInTheDocument();
  });
});

describe("Matchups : accueil", () => {
  it("duels fréquents, choisis d'un clic", async () => {
    const popular = mk();
    popular.getTierlist.mockResolvedValue(sampleTierlist());
    const bridge = await open(popular);
    // Sans champion, la voie ne change rien : pas de filtre.
    expect(screen.queryByRole("group", { name: "Voie" })).toBeNull();
    const frequent = await screen.findByRole("list", { name: "Duels fréquents" });
    await userEvent.click(within(frequent).getAllByRole("button", { name: /contre Jinx/ })[0]!);
    expect(await screen.findByRole("button", { name: /^Adversaire : Jinx/ })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Duels fréquents" })).not.toBeInTheDocument();
    expect(bridge.getTierlist).toHaveBeenCalled();
  });
});

describe("duels élargis", () => {
  const widened = () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockResolvedValue(
      response({
        games: 12,
        matchups: [
          { opponentId: 222, games: 310, winRate: 0.56, step: "tier" },
          { opponentId: 412, games: 90, winRate: 0.44, step: "twoPatches" },
        ],
      }),
    );
    return bridge;
  };

  it("écrit l'étape, et pas « N parties, patch X » à côté d'un duel élargi", async () => {
    await open(widened());
    await pick("Champion", "Ahri");
    await pick("Adversaire", "Thresh");
    const duel = await screen.findByRole("region", { name: "Ahri contre Thresh" });
    expect(duel).toHaveTextContent("Élargi : tous rangs, 2 patchs");
    expect(duel).not.toHaveTextContent("sur cette voie, patch");
    const chips = screen.getByRole("list", { name: "Duels connus" });
    expect(within(chips).getByRole("button", { name: /Thresh/ })).toHaveAttribute("data-tip", "tous rangs, 2 patchs");
    expect(within(chips).getByRole("button", { name: /Jinx/ })).not.toHaveAttribute("data-tip");
  });

  it("un duel à l'étape de la tranche garde son contexte", async () => {
    await open(widened());
    await pick("Champion", "Ahri");
    await pick("Adversaire", "Jinx");
    const duel = await screen.findByRole("region", { name: "Ahri contre Jinx" });
    expect(duel).toHaveTextContent("12 parties sur cette voie, patch 26.24");
    expect(duel).not.toHaveTextContent("Élargi");
  });

  it("aucun duel et aucune partie dans la tranche : pas de « 0 parties »", async () => {
    const bridge = mk();
    bridge.getChampionMatchups.mockResolvedValue(response({ games: 0, matchups: [], best: [], worst: [] }));
    await open(bridge);
    await pick("Champion", "Ahri");
    expect(await screen.findByText("Aucun adversaire n'atteint 50 parties.")).toBeInTheDocument();
  });
});

describe("duel ouvert depuis la recherche (J4-02)", () => {
  const search = async (text: string) => {
    await userEvent.keyboard("{Control>}k{/Control}");
    const box = screen.getByRole("combobox", { name: "Recherche un joueur ou un champion" });
    await userEvent.clear(box);
    await userEvent.type(box, text);
    await userEvent.keyboard("{Enter}");
  };
  const slot = (which: "Champion" | "Adversaire") => screen.getByRole("button", { name: new RegExp(`^${which} :`) });

  it("ouvre Duels avec les deux champions ; précédent et suivant les retrouvent", async () => {
    await open();
    await search("ahri vs jinx");
    expect(slot("Champion")).toHaveAccessibleName("Champion : Ahri");
    expect(slot("Adversaire")).toHaveAccessibleName("Adversaire : Jinx");
    await search("aatrox thresh");
    expect(slot("Champion")).toHaveAccessibleName("Champion : Aatrox");
    expect(slot("Adversaire")).toHaveAccessibleName("Adversaire : Thresh");
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(slot("Champion")).toHaveAccessibleName("Champion : Ahri");
    expect(slot("Adversaire")).toHaveAccessibleName("Adversaire : Jinx");
    await userEvent.click(screen.getByRole("button", { name: "Écran suivant" }));
    expect(slot("Adversaire")).toHaveAccessibleName("Adversaire : Thresh");
  });

  it("changer d'adversaire sur l'écran ne crée pas d'étape d'historique mais est retenu", async () => {
    await open();
    await search("ahri vs jinx");
    await userEvent.click(within(await screen.findByRole("list", { name: "Duels connus" })).getByRole("button", { name: /Thresh/ }));
    await search("aatrox thresh");
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(slot("Champion")).toHaveAccessibleName("Champion : Ahri");
    expect(slot("Adversaire")).toHaveAccessibleName("Adversaire : Thresh");
    // Une étape de plus en arrière précède le duel : pas l'ancien adversaire.
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(screen.queryByRole("button", { name: "Adversaire : Jinx" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Champion : Ahri" })).toBeNull();
  });
});
