import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleDetails, sampleKit, sampleState, sampleStats, sampleSynergies, sampleTierlist } from "../fixtures";
import { fakeBridge, type FakeBridge, withTierTable } from "../testing";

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

withTierTable();

describe("Page champion", () => {
  it("bande de stats du rôle le plus joué : tier, rang, taux et parties", async () => {
    await openChampion(idle(), "Ahri");
    const band = await screen.findByRole("region", { name: "Chiffres du champion" });
    for (const label of ["tier", "rang", "winrate", "pickrate", "banrate", "parties"]) expect(within(band).getByText(label)).toBeInTheDocument();
    expect(band).toHaveTextContent("1 / 2");
    expect(band).toHaveTextContent(/54,0\s%/);
  });

  it("rôles avec leur part de jeu ; en choisir un relit ses chiffres", async () => {
    const b = idle();
    await openChampion(b, "Ahri");
    const roles = await screen.findByRole("group", { name: "Rôle" });
    expect(within(roles).getByRole("button", { name: /Mid/ })).toHaveTextContent(/90,0\s%/);
    expect(within(roles).getByRole("button", { name: /Support/ })).toHaveTextContent(/10,0\s%/);
    // Une voie sans aucune partie n'a pas de bouton.
    expect(within(roles).queryByRole("button", { name: /Top/ })).toBeNull();
    await userEvent.click(within(roles).getByRole("button", { name: /Support/ }));
    expect(b.getChampionStats).toHaveBeenLastCalledWith(103, "support", "DIAMOND", null);
    expect(b.getChampionDetails).toHaveBeenLastCalledWith(103, "support", "DIAMOND", null);
  });

  it("les cinq compétences sous le nom, leur description en bulle", async () => {
    const b = idle();
    b.getChampionKit.mockResolvedValue(sampleKit());
    await openChampion(b, "Ahri");
    expect(await screen.findByRole("button", { name: "Q : Orbe" })).toHaveAttribute("data-tip", expect.stringContaining("Description de Q."));
    expect(screen.getByRole("heading", { level: 2, name: "Ahri" })).toBeInTheDocument();
  });

  it("seulement les blocs de la fiche : ni retour, ni fiche, ni changements de patch, ni ARAM", async () => {
    await openChampion(idle(), "Ahri");
    await screen.findByRole("region", { name: "Chiffres du champion" });
    for (const gone of [/Retour/, "ARAM"]) expect(within(screen.getByRole("main")).queryByRole("button", { name: gone })).toBeNull();
    for (const gone of [/Changements du patch/, "Fiche"]) expect(screen.queryByRole("region", { name: gone })).toBeNull();
  });

  it("onglets Build et Pro Builds : les pro builds sont dans le second", async () => {
    const b = idle();
    b.getChampionStats.mockResolvedValue(sampleStats());
    await openChampion(b, "Ahri");
    const tabs = await screen.findByRole("group", { name: "Contenu" });
    expect(within(tabs).getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
    await screen.findByRole("region", { name: "Build du patch" });
    await userEvent.click(within(tabs).getByRole("button", { name: "Pro Builds" }));
    expect(screen.queryByRole("region", { name: "Build du patch" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Matchups" })).toBeNull();
    expect(document.querySelector(".pro")).not.toBeNull();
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

  it("plusieurs builds : en choisir un change les objets, et c'est lui qui s'importe", async () => {
    const stats = sampleStats();
    const page = stats.runes.value;
    stats.builds = [
      { runes: page, core: stats.coreItems.value, games: 400, winRate: 0.56 },
      { runes: page, core: [3089, 6655, 4645], games: 200, winRate: 0.5 },
    ];
    const bridge = fakeBridge(sampleState({ stats }));
    bridge.getChampionStats.mockResolvedValue(stats);
    await openChampion(bridge, "Ahri");
    const list = within(await screen.findByRole("list", { name: "Builds" })).getAllByRole("button");
    expect(list[0]).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(list[1]!);
    const core = within(screen.getByRole("group", { name: "Core" })).getAllByRole("button");
    expect(core[0]).toHaveAccessibleName("Coiffe de Rabadon");
    await userEvent.click(screen.getByRole("button", { name: "Importer ce build" }));
    await waitFor(() => expect(bridge.importNow).toHaveBeenCalled());
    expect(bridge.chooseBuild).toHaveBeenCalledWith(1, 0);
  });

  it("en sélection, cliquer une suite d'objets suffit : elle part à l'overlay sans rien importer", async () => {
    const stats = sampleStats();
    stats.builds = [
      { runes: stats.runes.value, core: stats.coreItems.value, games: 400, winRate: 0.56 },
      { runes: stats.runes.value, core: [3089, 4645, 6655], games: 200, winRate: 0.5 },
    ];
    stats.coreVariants = [
      { value: stats.coreItems.value, games: 400, winRate: 0.56 },
      { value: [3089, 3157, 4645], games: 200, winRate: 0.5 },
    ];
    const bridge = fakeBridge(sampleState({ stats }));
    bridge.getChampionStats.mockResolvedValue(stats);
    await openChampion(bridge, "Ahri");
    const picks = within(await screen.findByRole("region", { name: "Build du patch" })).getAllByRole("button", { name: /^(Choisir|Dans l'overlay)$/ });
    expect(picks[0]).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(picks[1]!);
    // Runes inchangées, deuxième suite d'objets.
    expect(bridge.chooseBuild).toHaveBeenCalledWith(0, 2);
    expect(bridge.importNow).not.toHaveBeenCalled();
    expect(picks[1]).toHaveAttribute("aria-pressed", "true");
  });

  it("« Importer ce build » seulement pour le champion en sélection", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
    await openChampion(b, "Ahri");
    await userEvent.click(await screen.findByRole("button", { name: "Importer ce build" }));
    expect(b.importNow).toHaveBeenCalled();
  });

  it("pas d'import quand la fiche compte d'autres rangs que la sélection : ce serait un autre build", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle", stats: { ...sampleStats(), bracket: "EMERALD" } }));
    await openChampion(b, "Ahri", () => b.getChampionStats.mockResolvedValue({ ...sampleStats(), bracket: "GOLD" }));
    await screen.findByRole("group", { name: "Core" });
    expect(screen.queryByRole("button", { name: "Importer ce build" })).toBeNull();
  });

  it("aucune partie pour ce champion : état vide", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockResolvedValueOnce(sampleTierlist({ entries: [] })));
    expect((await screen.findAllByText(/Pas assez de parties/)).length).toBeGreaterThan(0);
  });

  it("serveur injoignable : alerte", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockRejectedValueOnce("unreachable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
  });

  it("sans champion choisi : invitation à passer par la tier list", async () => {
    start(idle(), "champion");
    expect(await screen.findByText(/Aucun champion choisi/)).toBeInTheDocument();
  });

  it("Barre du haut : la tier list reste l'entrée active pendant la page champion", async () => {
    await openChampion(idle(), "Ahri");
    await screen.findByRole("main", { name: "Ahri" });
    expect(screen.getByRole("button", { name: "Tier list" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Accueil" })).not.toHaveAttribute("aria-current");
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
    expect(await within(sec).findByText("Aucun")).toBeInTheDocument();
    const full = within(sec).getByRole("button", { name: "Liste complète" });
    expect(full.parentElement).toHaveClass("cp-sides");
    expect(full.previousElementSibling).toBeInTheDocument();
  });

  it("synergies : bon avec et mauvais avec", async () => {
    await openChampion(served(), "Ahri");
    const sec = await screen.findByRole("region", { name: "Matchups" });
    await userEvent.click(within(sec).getByRole("button", { name: "Synergies" }));
    expect(await within(sec).findByRole("list", { name: "Bon avec" })).toHaveTextContent("Lee Sin");
    expect(within(sec).getByRole("list", { name: "Mauvais avec" })).toHaveTextContent("Thresh");
  });


  it("trois courbes, ensembles d'objets sans échantillon trivial, objets par emplacement et stats", async () => {
    const b = served();
    const row = (value: number[], games: number) => [{ value, games, winRate: 0.55 }];
    b.getChampionDetails.mockResolvedValue(
      sampleDetails({
        itemQuads: row([6655, 4645, 3089, 3157], 90),
        figures: { cs15: 115.5, gold15: null, xp15: null, killParticipation: 0.51, damageShare: 0.18 },
      }),
    );
    await openChampion(b, "Ahri");
    const curves = await screen.findByRole("region", { name: "30 derniers jours" });
    expect(within(curves).getAllByRole("img")).toHaveLength(3);
    const sizes = await screen.findByRole("group", { name: "Ensembles d'objets" });
    expect(within(sizes).getAllByRole("button").map((x) => x.textContent)).toEqual(["2", "4"]);
    // L'ensemble de 3 n'a que quatre parties : ni onglet ni colonne.
    expect(within(sizes).getByRole("button", { name: "2 objets" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list", { name: "Objet 1" })).toBeInTheDocument();
    const stats = screen.getByRole("region", { name: "Moyennes par partie" });
    expect(stats).toHaveTextContent(/CS à 15 min115,5/);
    expect(stats).toHaveTextContent(/Participation aux kills51,0/);
    // Sans donnée, pas de ligne.
    expect(within(stats).queryByText("Or à 15 min")).toBeNull();
    expect(screen.getByRole("img", { name: /Victoires selon la durée/ })).toBeInTheDocument();
  });

  it("sans donnée : messages, pas de courbe", async () => {
    await openChampion(idle(), "Ahri");
    expect((await screen.findAllByText(/Pas assez de parties/)).length).toBeGreaterThan(0);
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
    expect(await within(build).findByRole("group", { name: "5e" })).toBeInTheDocument();
    // Un pourcentage ne va pas sans son effectif.
    const late = within(build).getByRole("group", { name: "4e" });
    within(late).getAllByRole("button")[0]!.focus();
    expect(await within(late).findByRole("tooltip")).toHaveTextContent(/\d\s%.*\d+ parties/);
  });

  it("se passe de ces options avec un ancien serveur", async () => {
    await openChampion(built(), "Ahri");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    expect(within(build).queryByRole("group", { name: "4e" })).toBeNull();
    expect(screen.queryByText("Objet 4")).toBeNull();
  });

  it("montre les icônes des compétences dans l'ordre à monter", async () => {
    await openChampion(built(), "Ahri");
    const order = await screen.findByRole("list", { name: "Ordre à monter" });
    expect(order.querySelectorAll("img")).toHaveLength(3);
  });

  it("cinq places de chaque côté de la liste complète, le nom lu sans être écrit", async () => {
    const b = idle();
    b.getChampionMatchups.mockResolvedValue({
      championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null, games: 400,
      matchups: [{ opponentId: 238, games: 80, winRate: 0.56 }],
      best: [{ opponentId: 238, games: 80, winRate: 0.56 }],
      worst: [],
    });
    await openChampion(b, "Ahri");
    const good = await screen.findByRole("list", { name: "Bon contre" });
    const card = within(good).getByRole("button");
    expect(card).toHaveTextContent("80 parties");
    expect(card.querySelector(".cp-card-name, .cp-lane-tag")).toBeNull();
    // Les places manquantes restent : rien ne se décale.
    expect(good.querySelectorAll("li")).toHaveLength(5);
    expect(screen.queryByRole("group", { name: "Voie des duels" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choisir un adversaire" })).toBeNull();
    expect(screen.queryByRole("region", { name: /Âmes de dragon/ })).toBeNull();
  });
});

describe("duels : des parties mais aucun adversaire à 50", () => {
  it("écrit le nombre de parties", async () => {
    const bridge = idle();
    bridge.getChampionMatchups.mockResolvedValue({ championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null, games: 212, matchups: [], best: [], worst: [] });
    await openChampion(bridge, "Ahri");
    expect((await screen.findAllByText("Pas assez de parties.")).length).toBeGreaterThan(0);
  });
});
