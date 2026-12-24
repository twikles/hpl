import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import Champion from "./Champion";
import { sampleState as mkState } from "../fixtures";
import type { PlayerView } from "../player";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDetails, sampleKit, sampleState, sampleStats, sampleSynergies, sampleTierlist, samplePatchChanges } from "../fixtures";
import type { PatchChanges } from "../generated/PatchChanges";
import { fakeBridge, type FakeBridge } from "../testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

function start(bridge: FakeBridge, initialTab?: string) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab as never} />
    </BridgeContext.Provider>,
  );
}

async function openChampion(bridge: FakeBridge, name: string, beforeOpen?: () => void) {
  start(bridge);
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
  beforeOpen?.();
  await userEvent.click((await screen.findAllByRole("button", { name: `Ouvrir la page de ${name}` }))[0]!);
}

describe("Page champion", () => {
  it("bande de stats du rôle le plus joué : tier, rang, taux et parties", async () => {
    await openChampion(idle(), "Ahri");
    const band = await screen.findByRole("region", { name: "Chiffres du champion" });
    for (const label of ["Tier", "Rang", "Victoires", "Jeu", "Bans", "Parties"]) expect(within(band).getByText(label)).toBeInTheDocument();
    expect(band).toHaveTextContent("1/2");
    expect(band).toHaveTextContent(/54,0/);
  });

  it("rôles avec leur part de jeu ; en choisir un relit ses chiffres", async () => {
    const b = idle();
    await openChampion(b, "Ahri");
    const roles = await screen.findByRole("group", { name: "Rôle" });
    expect(within(roles).getByRole("button", { name: /Mid/ })).toHaveTextContent(/90,0\s%/);
    expect(within(roles).getByRole("button", { name: /Support/ })).toHaveTextContent(/10,0\s%/);
    expect(within(roles).getByRole("button", { name: /Top/ })).toBeDisabled();
    await userEvent.click(within(roles).getByRole("button", { name: /Support/ }));
    expect(b.getChampionStats).toHaveBeenLastCalledWith(103, "support", "DIAMOND", null);
    expect(b.getChampionDetails).toHaveBeenLastCalledWith(103, "support", "DIAMOND", null);
  });

  it("les sorts du champion, avec la description de celui qu'on survole", async () => {
    const b = idle();
    b.getChampionKit.mockResolvedValue(sampleKit());
    await openChampion(b, "Ahri");
    await userEvent.hover(await screen.findByRole("button", { name: "Q : Orbe" }));
    expect(screen.getByText("Description de Q.")).toBeInTheDocument();
  });

  it("le retour ramène à la tier list", async () => {
    await openChampion(idle(), "Ahri");
    await userEvent.click(await screen.findByRole("button", { name: "Retour à la tier list" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("changements du patch du champion, avec mot en plus de la flèche", async () => {
    await openChampion(idle(), "Ahri");
    const sec = await screen.findByRole("region", { name: "Changements du patch 26.10" });
    expect(within(sec).getByText("Armure")).toBeInTheDocument();
    expect(within(sec).getAllByText("en baisse").length).toBeGreaterThan(0);
  });

  it("champion sans changement : message ; ancien serveur : section absente", async () => {
    await openChampion(idle(), "Orianna");
    expect(await screen.findByText(/Aucun changement de statistique pour ce champion/)).toBeInTheDocument();
  });

  it("ancien serveur (not_found) : pas de section changements", async () => {
    const b = idle();
    b.getPatchChanges.mockRejectedValue("not_found");
    await openChampion(b, "Ahri");
    await screen.findByRole("region", { name: "Chiffres du champion" });
    expect(screen.queryByRole("region", { name: /Changements du patch/ })).not.toBeInTheDocument();
  });

  it("build du serveur pour n'importe quel champion ; bulle d'objet avec prix et texte", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
    b.getChampionStats.mockResolvedValue(sampleStats());
    await openChampion(b, "Orianna");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    expect(within(build).queryByRole("button", { name: "Importer ce build" })).not.toBeInTheDocument();
    await userEvent.hover(within(build).getAllByRole("button", { name: "Compagnon de Luden" })[0]!);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("2 850");
    expect(tip).toHaveTextContent("600 mana");
  });

  it("« Importer ce build » seulement pour le champion en sélection", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
    await openChampion(b, "Ahri");
    await userEvent.click(await screen.findByRole("button", { name: "Importer ce build" }));
    expect(b.importNow).toHaveBeenCalled();
  });

  it("aucune partie pour ce champion : état vide", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockResolvedValueOnce(sampleTierlist({ entries: [] })));
    expect(await screen.findByText(/Pas encore de parties analysées pour ce champion/)).toBeInTheDocument();
  });

  it("serveur injoignable : alerte", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockRejectedValueOnce("unreachable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
  });

  it("sans champion choisi : invitation à passer par la tier list", async () => {
    start(idle(), "champion");
    expect(await screen.findByText(/ouvre-en un depuis la tier list/)).toBeInTheDocument();
  });

  it("Sidebar : la tier list reste l'entrée active pendant la page champion", async () => {
    await openChampion(idle(), "Ahri");
    await screen.findByRole("main", { name: "Ahri" });
    expect(screen.getByRole("button", { name: "Tier list & Builds" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Tableau de bord" })).not.toHaveAttribute("aria-current");
  });

  it("réponse tardive des changements après un changement de champion : ignorée", async () => {
    const bridge = idle();
    let late!: (p: PatchChanges) => void;
    bridge.getPatchChanges.mockImplementationOnce(() => new Promise<PatchChanges>((r) => (late = r)));
    const props = (championId: number) => ({
      state: mkState({ lcu: "connected", phase: "idle", selection: null, stats: null }),
      player: {} as PlayerView,
      catalog: sampleCatalog(),
      onSearch: () => {},
      onBack: () => {},
      onSettings: () => {},
      onNavigate: () => {},
      championId,
      onChampion: () => {},
      onMatchups: () => {},
      match: null,
      onMatch: () => {},
    });
    const ui = (id: number) => (
      <BridgeContext.Provider value={bridge}>
        <Champion {...props(id)} />
      </BridgeContext.Provider>
    );
    const { rerender } = render(ui(103));
    rerender(ui(266));
    await screen.findByRole("region", { name: "Changements du patch 26.10" });
    await act(async () => late(samplePatchChanges()));
    // Ahri (103) avait des changements d'armure ; la page affiche Aatrox.
    expect(screen.queryByText("Armure")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Changements du patch 26.10" })).toHaveTextContent("mystere");
  });
});

describe("Page champion : matchups, courbes et tableaux", () => {
  const duels = {
    championId: 103,
    role: "mid" as const,
    patch: "26.10",
    fromPreviousPatch: false,
    bracket: "DIAMOND" as const,
    bracketMax: null,
    games: 400,
    matchups: [
      { opponentId: 238, games: 80, winRate: 0.56 },
      { opponentId: 61, games: 120, winRate: 0.45 },
    ],
    best: [{ opponentId: 238, games: 80, winRate: 0.56 }],
    worst: [{ opponentId: 61, games: 120, winRate: 0.45 }],
  };
  const served = () => {
    const b = idle();
    b.getChampionMatchups.mockResolvedValue(duels);
    b.getChampionSynergies.mockResolvedValue(sampleSynergies());
    b.getChampionDetails.mockResolvedValue(sampleDetails());
    return b;
  };

  it("bon contre et mauvais contre, écart en points, puis la liste complète", async () => {
    await openChampion(served(), "Ahri");
    const sec = await screen.findByRole("region", { name: "Matchups" });
    expect(await within(sec).findByRole("list", { name: "Bon contre" })).toHaveTextContent(/\+6,0\spt/);
    expect(within(sec).getByRole("list", { name: "Mauvais contre" })).toHaveTextContent(/\u22125,0\spt/);
    await userEvent.click(within(sec).getByRole("button", { name: "Liste complète" }));
    expect(within(within(sec).getByRole("list", { name: "Tous les matchups" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("un côté sans duel le dit, et « Liste complète » vient après les deux colonnes", async () => {
    const b = served();
    b.getChampionMatchups.mockResolvedValue({ ...duels, best: [] });
    await openChampion(b, "Ahri");
    const sec = await screen.findByRole("region", { name: "Matchups" });
    expect(await within(sec).findByText("Aucun duel favorable avec assez de parties.")).toBeInTheDocument();
    const full = within(sec).getByRole("button", { name: "Liste complète" });
    expect(full.previousElementSibling).toHaveClass("cp-sides");
  });

  it("synergies : bon avec et mauvais avec", async () => {
    await openChampion(served(), "Ahri");
    const sec = await screen.findByRole("region", { name: "Matchups" });
    await userEvent.click(within(sec).getByRole("button", { name: "Synergies" }));
    expect(await within(sec).findByRole("list", { name: "Bon avec" })).toHaveTextContent("Lee Sin");
    expect(within(sec).getByRole("list", { name: "Mauvais avec" })).toHaveTextContent("Thresh");
  });

  it("la case « ? » : adversaires cherchables, avec le duel choisi", async () => {
    await openChampion(served(), "Ahri");
    await userEvent.click(await screen.findByRole("button", { name: "Choisir un adversaire" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Chercher un adversaire" }), "ori");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Adversaires" })).getByRole("button", { name: /Orianna.*120 parties/ }));
    expect(screen.getByRole("status", { name: "Duel choisi" })).toHaveTextContent(/45,0\s%/);
  });

  it("courbes par jour, tableaux de build et winrate par durée", async () => {
    await openChampion(served(), "Ahri");
    const curves = await screen.findByRole("region", { name: "30 derniers jours" });
    expect(within(curves).getAllByRole("img")).toHaveLength(3);
    // Le chiffre à côté de chaque courbe est celui du dernier jour, et le dit.
    expect(within(curves).getAllByText("dernier jour")).toHaveLength(3);
    const sets = await screen.findByRole("table", { name: "Ensembles d'objets" });
    expect(within(sets).getAllByRole("row")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "3 objets" }));
    // Quatre parties seulement : ligne grisée.
    expect(within(screen.getByRole("table", { name: "Ensembles d'objets" })).getAllByRole("row")[1]).toHaveClass("thin");
    expect(screen.getByRole("img", { name: /Victoires selon la durée/ })).toBeInTheDocument();
  });

  it("sans donnée : messages, pas de courbe", async () => {
    await openChampion(idle(), "Ahri");
    expect(await screen.findByText(/Pas encore assez de parties pour comparer/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "30 derniers jours" })).not.toBeInTheDocument();
  });
});

describe("Page champion : carte de build et duels", () => {
  const built = () => {
    const b = idle();
    b.getChampionStats.mockResolvedValue(sampleStats());
    b.getChampionDetails.mockResolvedValue(sampleDetails());
    b.getChampionKit.mockResolvedValue(sampleKit());
    return b;
  };
  const slots = [6655, 4645, 3089, 3157, 3135].map((value, i) => [{ value, games: 100 - i, winRate: 0.52 }]);

  it("propose les 4e et 5e objets quand le serveur les connaît", async () => {
    const b = built();
    b.getChampionDetails.mockResolvedValue(sampleDetails({ itemSlots: slots }));
    await openChampion(b, "Ahri");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    expect(await within(build).findByRole("group", { name: "Options pour le 4e objet" })).toBeInTheDocument();
    expect(within(build).getByRole("group", { name: "Options pour le 5e objet" })).toBeInTheDocument();
    // Un pourcentage ne va pas sans son effectif.
    expect(within(build).getByRole("group", { name: "Options pour le 4e objet" })).toHaveTextContent("97 parties");
  });

  it("se passe de ces options avec un ancien serveur", async () => {
    await openChampion(built(), "Ahri");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    expect(within(build).queryByRole("group", { name: /Options pour le/ })).toBeNull();
    expect(screen.queryByText("Objet 4")).toBeNull();
  });

  it("montre les icônes des compétences dans l'ordre à monter", async () => {
    await openChampion(built(), "Ahri");
    const order = await screen.findByRole("list", { name: "Ordre à monter" });
    expect(order.querySelectorAll("img")).toHaveLength(3);
  });

  it("dit que la valeur des courbes est celle du dernier jour", async () => {
    const b = idle();
    b.getChampionDetails.mockResolvedValue(sampleDetails());
    await openChampion(b, "Ahri");
    const curves = await screen.findByRole("region", { name: "30 derniers jours" });
    expect(within(curves).getAllByText(/dernier jour/)).toHaveLength(3);
  });

  it("indique la voie sur chaque carte de duel", async () => {
    const b = idle();
    b.getChampionMatchups.mockResolvedValue({
      championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null, games: 400,
      matchups: [{ opponentId: 238, games: 80, winRate: 0.56 }],
      best: [{ opponentId: 238, games: 80, winRate: 0.56 }],
      worst: [],
    });
    await openChampion(b, "Ahri");
    const good = await screen.findByRole("list", { name: "Bon contre" });
    for (const card of within(good).getAllByRole("listitem")) expect(card.querySelector(".cp-lane-tag")).toHaveTextContent("Mid");
  });
});

describe("duels : des parties mais aucun adversaire à 50", () => {
  it("écrit le nombre de parties", async () => {
    const bridge = idle();
    bridge.getChampionMatchups.mockResolvedValue({ championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null, games: 212, matchups: [], best: [], worst: [] });
    await openChampion(bridge, "Ahri");
    expect(await screen.findByText("212 parties, aucun adversaire n'atteint 50.")).toBeInTheDocument();
  });
});
