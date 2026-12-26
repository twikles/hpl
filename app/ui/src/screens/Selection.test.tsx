import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { Radar } from "../components/selection/Teams";
import { BridgeContext } from "../bridge";
import { sampleDetails, sampleDraft, sampleLabels, sampleSettings, sampleState, sampleStats, sampleTierlist, tierEntry } from "../fixtures";
import type { AppState } from "../generated/AppState";
import { fakeBridge, type FakeBridge, settingsPage, buildTab } from "../testing";

function renderApp(state: AppState | null, settings = sampleSettings(), initialTab: "selection" | "settings" = "selection") {
  const bridge = fakeBridge(state, settings);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

/** Patch et tranche : affichés dans les Réglages depuis P0-12. */
/** « Stats en cours » est sur la page « Sélection des champions ». */
const current = async (text: string) => {
  await settingsPage("Sélection des champions", { advanced: true });
  return screen.findByText((c) => c.endsWith(text) && c.startsWith("patch "));
};

const importButton = () => screen.getByRole("button", { name: "Importer runes, sorts et objets" });

describe("Sélection", () => {
  it("renders the champion, its stats and an enabled import button", async () => {
    const bridge = renderApp(sampleState());
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
    expect(screen.getByText("rôle assigné : Mid")).toBeInTheDocument();
    expect(screen.getAllByText("Électrocution").some((e) => !e.closest("[aria-hidden]"))).toBe(true);
    expect(screen.getByText("Compagnon de Luden")).toBeInTheDocument();
    expect(screen.queryByText("11 min")).toBeNull();
    expect(importButton()).toBeEnabled();
    await userEvent.click(importButton());
    expect(bridge.importNow).toHaveBeenCalledTimes(1);
  });

  it("settings show the patch and the rank bracket actually used", async () => {
    const stats = { ...sampleState().stats!, bracket: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "PLATINUM" }), sampleSettings(), "settings");
    // Stats shown: their bracket (the server's answer).
    expect(await current("patch 26.24 · EUW · or+")).toBeInTheDocument();
    cleanup();
    // No stats yet: the bracket that will be requested.
    renderApp(sampleState({ phase: "idle", stats: null, loading: true, bracket: "ALL" }), sampleSettings(), "settings");
    expect(await current("· EUW · tous")).toBeInTheDocument();
  });

  it("settings show the Auto range (own tier and the one above)", async () => {
    const stats = { ...sampleState().stats!, bracket: "SILVER" as const, bracketMax: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "SILVER", bracketMax: "GOLD" }), sampleSettings(), "settings");
    expect(await current("· EUW · argent–or")).toBeInTheDocument();
    cleanup();
    // A server without bounds answers « silver and above » (no bracketMax,
    // read as null by the app core): shown as such.
    const old = { ...stats, bracketMax: null };
    renderApp(sampleState({ phase: "idle", stats: old, bracket: "SILVER", bracketMax: "GOLD" }), sampleSettings(), "settings");
    expect(await current("· EUW · argent+")).toBeInTheDocument();
  });

  it("shows no-data message and disables import", () => {
    renderApp(sampleState({ stats: null, statsError: "no_data" }));
    expect(screen.getByText("Pas assez de parties sur ce patch pour ce champion à ce rôle.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importer runes, sorts et objets" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
  });

  it.each([
    ["unreachable", "Serveur de stats injoignable. Vérifie l'adresse dans Réglages."],
    ["unauthorized", "Clé d'accès refusée par le serveur."],
    ["server", "Le serveur de stats a rencontré une erreur."],
  ] as const)("shows the %s error", (kind, text) => {
    renderApp(sampleState({ stats: null, statsError: kind }));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(importButton()).toBeDisabled();
  });

  it("a stats error offers Réessayer, which asks the core to refetch", async () => {
    const bridge = renderApp(sampleState({ stats: null, statsError: "unreachable" }));
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(bridge.importNow).toHaveBeenCalledTimes(1);
  });

  it("no Réessayer button without an error", () => {
    renderApp(sampleState());
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    renderApp(sampleState({ stats: null, loading: true }));
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  });

  it("clicking Jungle asks for the jungle role", async () => {
    const bridge = renderApp(sampleState());
    const roles = screen.getByRole("group", { name: "Rôle" });
    expect(within(roles).getByRole("button", { name: "Mid" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(roles).getByRole("button", { name: "Jungle" }));
    expect(bridge.setRole).toHaveBeenCalledWith("jungle");
  });

  it("unnamed runes and items: a generic label, never « #id »", async () => {
    const labels = sampleLabels();
    delete labels.runeNames[8112];
    delete labels.itemNames[6655];
    renderApp(sampleState({ labels }));
    // La rune clé est lue puis écrite à côté de son image ; l'objet n'est que lu.
    expect(screen.getAllByText("Inconnu").filter((e) => !e.closest("[aria-hidden]"))).toHaveLength(2);
    await buildTab("Arbre de runes");
    expect(screen.getByText("Inconnu")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/#(8112|6655)/);
  });

  it("shows shard names from the core's labels, a generic one otherwise", () => {
    const labels = sampleLabels();
    delete labels.runeNames[5001];
    renderApp(sampleState({ labels }));
    expect(screen.getByText("Vitesse d'attaque")).toBeInTheDocument();
    expect(screen.getByText("Force adaptative")).toBeInTheDocument();
    expect(screen.getByText("Inconnu")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("#5001");
  });

  it("flags previous-patch and low-data stats", () => {
    const s = sampleState();
    s.stats = { ...s.stats!, fromPreviousPatch: true, lowData: true };
    renderApp(s);
    expect(screen.getByText(/^Stats du patch précédent/)).toBeInTheDocument();
    expect(screen.getByText("Peu de données")).toBeInTheDocument();
  });

  it("shows the last import result", () => {
    renderApp(
      sampleState({
        lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: "error" } },
      }),
    );
    const parts = screen.getByText("runes ✓ · sorts ✓ · objets ✗");
    // Écrit à l'écran, pas seulement lu.
    expect(parts.closest(".sr-only")).toBeNull();
  });

  it("says why spells or items were not imported", () => {
    renderApp(
      sampleState({
        lastImport: {
          atMs: Date.now(),
          result: { runes: "ok", spells: "error", items: "error", spellsError: "refus A", itemsError: "refus B" },
        },
      }),
    );
    expect(screen.getByText("Sorts : refus A.")).toBeInTheDocument();
    expect(screen.getByText("Objets : refus B.")).toBeInTheDocument();
  });
});

const inDraft = (over: Partial<AppState> = {}) => sampleState({ draft: sampleDraft(), ...over });
const ids = [266, 64, 103, 222, 412, 122, 245, 238, 51, 99];
const roleOf = ["top", "jungle", "mid", "adc", "support", "top", "jungle", "mid", "adc", "support"] as const;
function renderDraft(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getTierlist.mockResolvedValue(
    sampleTierlist({ entries: ids.map((id, i) => tierEntry(id, roleOf[i]!, { winRate: i < 5 ? 0.53 : 0.49, games: 900, grade: "S" })) }),
  );
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("Sélection : équipes et estimation", () => {
  it("cinq cartes par équipe avec champion, tier et position, sans nom de joueur", async () => {
    renderDraft(inDraft());
    const mine = await screen.findByRole("list", { name: "Ton équipe" });
    const theirs = screen.getByRole("list", { name: "Équipe adverse" });
    expect(within(mine).getAllByRole("listitem")).toHaveLength(5);
    expect(within(theirs).getAllByRole("listitem")).toHaveLength(5);
    expect(await within(mine).findByText("Ahri")).toBeInTheDocument();
    expect(within(mine).getAllByText("S").length).toBe(5);
    expect(within(mine).getByText("Jungle")).toBeInTheDocument();
    expect(within(theirs).queryByText("Jungle")).not.toBeInTheDocument();
    expect(screen.getByRole("main").textContent).not.toContain("Lavande");
  });

  it("emplacement vide et champion survolé sont dits", async () => {
    const draft = sampleDraft();
    draft.enemies[0] = { championId: 0, role: null, me: false, hovering: false };
    draft.allies[0] = { ...draft.allies[0]!, hovering: true };
    renderDraft(inDraft({ draft }));
    expect(await screen.findByText("Pas encore choisi")).toBeInTheDocument();
    expect(screen.getByText("survolé")).toBeInTheDocument();
  });

  it("compte à rebours jusqu'au lancement", async () => {
    renderDraft(inDraft({ draft: sampleDraft({ endsAtMs: Date.now() + 30_000 }) }));
    const timer = await screen.findByRole("timer");
    expect(timer).toHaveTextContent("La partie commence dans");
    expect(timer).toHaveTextContent(/0:(29|30)/);
  });

  it("estimation : winrate moyen des deux équipes, seulement avec assez de champions", async () => {
    renderDraft(inDraft());
    const mine = (await screen.findByRole("list", { name: "Ton équipe" })).closest("section")!;
    await vi.waitFor(() => expect(mine).toHaveTextContent(/53,0\s%/));
    expect(screen.getByRole("list", { name: "Équipe adverse" }).closest("section")).toHaveTextContent(/49,0\s%/);
    expect(within(mine).getByRole("img", { name: /winrate moyen \(5 alliés, 5 adverses\)/ })).toBeInTheDocument();
    cleanup();
    renderDraft(inDraft(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] })));
    const team = (await screen.findByRole("list", { name: "Ton équipe" })).closest("section")!;
    expect(team).not.toHaveTextContent("%");
    expect(team).toHaveTextContent("Il faut 3 champions choisis par équipe pour comparer");
    // La raison se voit aussi, de chaque côté.
    for (const why of screen.getAllByText("dès 3 champions")) expect(why.closest(".sr-only")).toBeNull();
    expect(screen.getAllByText("dès 3 champions")).toHaveLength(2);
  });

  it("estimation : un seul camp connu garde son pourcentage, l'autre dit ce qui manque", async () => {
    const draft = sampleDraft();
    renderDraft(inDraft({ draft: { ...draft, enemies: draft.enemies.map((p, i) => (i < 2 ? p : { ...p, championId: 0 })) } }));
    const side = (name: string) => screen.getByRole("list", { name }).closest("section")!;
    await screen.findByRole("list", { name: "Ton équipe" });
    await vi.waitFor(() => expect(side("Ton équipe")).toHaveTextContent(/53,0\s%/));
    expect(within(side("Ton équipe")).queryByText("dès 3 champions")).toBeNull();
    expect(side("Équipe adverse")).not.toHaveTextContent("%");
    expect(within(side("Équipe adverse")).getByText("dès 3 champions")).toHaveAttribute("data-tip", "Il faut 3 champions choisis par équipe pour comparer");
  });

  it("radar affiché avec des données suffisantes, absent sinon", async () => {
    renderDraft(inDraft(), (b) => {
      b.getChampionDetails.mockResolvedValue(sampleDetails({ byDuration: [15, 30, 40].map((fromMin) => ({ fromMin, games: 100, winRate: 0.5 })) }));
      b.getChampionAverages.mockResolvedValue({
        championId: 1, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null,
        games: 800, lowData: false, durationS: 1800, kills: 5, deaths: 5, assists: 5,
        csPerMin: 7, goldPerMin: 400, damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 1,
      });
    });
    await buildTab("Équipes");
    expect(await screen.findByRole("img", { name: /Profil des équipes/ })).toBeInTheDocument();
    cleanup();
    renderDraft(inDraft());
    await screen.findByRole("list", { name: "Ton équipe" });
    expect(screen.queryByRole("img", { name: /Profil des équipes/ })).not.toBeInTheDocument();
    // L'onglet reste, avec la grille vide et la raison.
    await buildTab("Équipes");
    expect(document.querySelectorAll(".sx-radar polygon.grid")).toHaveLength(3);
    expect(screen.getByText("Il faut 3 champions choisis par équipe pour comparer", { selector: ".dr-radar *" })).toBeInTheDocument();
  });

  it("stats des deux équipes en haut dès les bans, sans rien ouvrir", async () => {
    renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK" }) }), (b) => {
      b.getChampionDetails.mockResolvedValue(sampleDetails({ byDuration: [15, 30, 40].map((fromMin) => ({ fromMin, games: 100, winRate: 0.5 })) }));
      b.getChampionAverages.mockResolvedValue({
        championId: 1, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null,
        games: 800, lowData: false, durationS: 1800, kills: 5, deaths: 5, assists: 5,
        csPerMin: 7, goldPerMin: 400, damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 1,
      });
    });
    const table = await screen.findByRole("table", { name: "Les deux équipes" });
    await vi.waitFor(() => expect(within(table).getAllByRole("columnheader")).toHaveLength(4));
    for (const name of ["Ton équipe", "Équipe adverse"]) {
      const cells = within(within(table).getByRole("row", { name: new RegExp(`^${name}`) })).getAllByRole("cell");
      expect(cells).toHaveLength(4);
      // Début, milieu, fin de partie : les mêmes valeurs que le radar.
      for (const cell of cells.slice(1)) expect(cell).toHaveTextContent(/50,0\s%/);
    }
    expect(screen.getByRole("region", { name: "Ton choix" })).toBeInTheDocument();
  });

  it("pick à l'aveugle : les chiffres de mon équipe seule, sans gagnant ni chiffre inventé en face", async () => {
    const blind = sampleDraft({ phase: "BAN_PICK" });
    blind.enemies = blind.enemies.map((p) => ({ ...p, championId: 0 }));
    renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: blind }));
    const table = await screen.findByRole("table", { name: "Les deux équipes" });
    const mine = within(table).getByRole("row", { name: /^Ton équipe/ });
    expect(within(mine).getAllByRole("cell")[0]).toHaveTextContent(/\d+,\d\s%/);
    expect(table.querySelector(".up")).toBeNull();
    const theirs = within(table).getByRole("row", { name: /^Équipe adverse/ });
    expect(theirs).toHaveTextContent("dès 3 champions");
    expect(theirs).not.toHaveTextContent("%");
  });

  it("moins de trois champions par équipe : une phrase, ni tableau ni chiffre ; tier list en panne : le dit", async () => {
    const few = sampleDraft({ phase: "BAN_PICK" });
    const two = (picks: typeof few.allies) => picks.map((p, i) => (i < 2 ? p : { ...p, championId: 0 }));
    few.allies = two(few.allies);
    few.enemies = two(few.enemies);
    renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: few }));
    expect(await screen.findByText(/dès qu'elle a 3 champions/)).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Les deux équipes" })).toBeNull();
    cleanup();
    renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK" }) }), (b) => b.getTierlist.mockRejectedValue("unreachable"));
    expect(await screen.findByText("Stats des équipes indisponibles pour le moment.")).toBeInTheDocument();
  });

  it("équipes visibles avant d'avoir un champion", async () => {
    renderDraft(inDraft({ selection: null, stats: null, labels: null }));
    expect(await screen.findByRole("list", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByText("Choisis un champion pour voir les runes et le build.")).toBeInTheDocument();
  });
});

describe("Sélection : builds, sorts et objets", () => {
  /** Le build le plus joué est aussi `runes` et `coreItems`, comme le serveur l'envoie. */
  const builds = () => {
    const s = sampleStats();
    const page = s.runes.value;
    s.builds = [
      { runes: page, core: s.coreItems.value, games: 4210, winRate: 0.561 },
      { runes: { ...page, perkIds: [8128, 8139, 8138, 8106, 8210, 8237] }, core: [3089, 6655, 4645], games: 900, winRate: 0.49 },
      { runes: page, core: [3089, 4645, 6655], games: 40, winRate: 0.9 },
    ];
    return s;
  };
  const rows = async () => within(await screen.findByRole("list", { name: "Builds" })).getAllByRole("button");

  it("chaque ligne : rune clé · premier objet, son effectif, sans « variante » ni « Recommandé »", async () => {
    renderDraft(inDraft({ stats: builds() }));
    const [first, second, third] = await rows();
    expect(first).toHaveAccessibleName(/^Électrocution · Compagnon de Luden/);
    expect(first).toHaveTextContent("Électrocution");
    expect(first).toHaveTextContent(/4\s210 parties/);
    expect(second).toHaveAccessibleName(/Coiffe de Rabadon/);
    expect(third).toHaveAccessibleName(/^Électrocution · Coiffe de Rabadon/);
    expect(screen.queryByText(/variante|Recommandé/i)).not.toBeInTheDocument();
    // Sous 50 parties, le winrate reste neutre.
    expect(third!.querySelector("b")!.className).toBe("");
  });

  it("le premier est sélectionné ; en choisir un autre le demande au cœur sans rien importer", async () => {
    const bridge = renderDraft(inDraft({ stats: builds() }));
    const list = await rows();
    expect(list[0]).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(list[1]!);
    expect(bridge.chooseBuild).toHaveBeenLastCalledWith(1, 1);
    expect(bridge.importNow).not.toHaveBeenCalled();
  });

  it("le build choisi par le cœur est celui affiché", async () => {
    renderDraft(inDraft({ stats: builds(), buildChoice: { runes: 1, core: 1 } }));
    expect((await rows())[1]).toHaveAttribute("aria-pressed", "true");
    // À l'essentiel comme dans l'onglet des objets.
    expect(document.querySelector(".bp-group.core")).toHaveTextContent(/Coiffe de Rabadon.*Compagnon de Luden/);
    await buildTab("Objets");
    const order = screen.getByRole("list", { name: "Build principal" });
    expect(within(order).getAllByRole("listitem")[0]).toHaveTextContent("Coiffe de Rabadon");
  });

  it("serveur sans builds : pas de liste à une ligne, le build qui sera importé", async () => {
    renderDraft(inDraft());
    await screen.findByRole("tab", { name: "L'essentiel" });
    expect(screen.queryByRole("list", { name: "Builds" })).not.toBeInTheDocument();
    expect(document.querySelector(".bp-page .keyrune")).toHaveTextContent("Électrocution");
    expect(document.querySelector(".bp-group.core")).toHaveTextContent("Compagnon de Luden");
  });

  it("« Importé » seulement pour ce que le dernier import a posé", async () => {
    renderDraft(inDraft({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: "error" } } }));
    expect((await screen.findByText("runes ✓ · sorts ✓ · objets ✗")).closest(".sr-only")).toBeNull();
    expect(screen.queryByText("Tout est importé")).not.toBeInTheDocument();
    cleanup();
    renderDraft(inDraft({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: "ok" } } }));
    expect(await screen.findByText("Tout est importé")).toBeInTheDocument();
    expect(screen.getByText("runes ✓ · sorts ✓ · objets ✓")).toHaveClass("sr-only");
  });

  it("inverser D et F change le réglage du Flash", async () => {
    const bridge = renderDraft(inDraft());
    await userEvent.click(await screen.findByRole("button", { name: "Inverser D et F" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ flashKey: "D" }));
    expect(bridge.importNow).not.toHaveBeenCalled();
  });

  it("objets hors build principal avec leur fréquence, hors build principal", async () => {
    renderDraft(inDraft(), (b) =>
      b.getChampionDetails.mockResolvedValue(
        sampleDetails({ games: 1000, itemSlots: [[{ value: 6655, games: 600, winRate: 0.5 }], [{ value: 3157, games: 250, winRate: 0.5 }], [{ value: 3157, games: 50, winRate: 0.5 }]] }),
      ),
    );
    await buildTab("Objets");
    const list = await screen.findByRole("list", { name: "Objets complétés" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/30\s%/);
  });
});

describe("Sélection : places réservées et serveur absent", () => {
  it("sans données, les équipes restent et l'erreur prend la place du build", async () => {
    renderDraft(inDraft({ stats: null, statsError: "unreachable" }), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] })));
    expect((await screen.findByRole("list", { name: "Ton équipe" })).closest("section")).toHaveTextContent("Il faut 3 champions choisis par équipe pour comparer");
    expect(within(screen.getByRole("tabpanel", { name: "L'essentiel" })).getByRole("alert")).toHaveTextContent("Serveur de stats injoignable");
    expect(screen.getByText("Import indisponible sans stats")).toBeInTheDocument();
  });

  it("le dernier build connu est signalé", async () => {
    renderDraft(inDraft({ statsCached: true }));
    const mark = await screen.findByRole("img", { name: "Dernier build connu" });
    expect(mark).toHaveAttribute("data-tip", "Dernier build connu");
    expect(screen.getByRole("button", { name: "Importer runes, sorts et objets" })).toBeEnabled();
  });

  it("le dernier build connu ne s'importe pas tant que le serveur n'a pas répondu", async () => {
    renderDraft(inDraft({ statsCached: true, loading: true, lastImport: null }));
    await screen.findByRole("img", { name: "Dernier build connu" });
    expect(screen.getByRole("button", { name: "Importer runes, sorts et objets" })).toBeDisabled();
    expect(screen.queryByText("Import indisponible sans stats")).toBeNull();
  });
});

describe("Sélection et En cours : repères hors partie", () => {
  const over = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null });
  beforeEach(() => localStorage.clear());

  it("le menu signale la sélection en cours", async () => {
    renderDraft(inDraft());
    expect(await screen.findByRole("img", { name: "Sélection en cours" })).toBeInTheDocument();
  });

  it("la page champion ouverte depuis la Sélection y revient, jusqu'à la fin de la sélection", async () => {
    const bridge = renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK" }) }), (b) =>
      b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [tierEntry(4, "mid", { games: 900 })] })),
    );
    const menu = within(screen.getByRole("navigation", { name: "Navigation" }));
    const open = async () => userEvent.click(within(await screen.findByRole("list", { name: "Champions à choisir" })).getAllByRole("button")[0]!);
    await open();
    const back = await screen.findByRole("button", { name: "Retour à la sélection" });
    expect(menu.getByRole("button", { name: /^Sélection/ })).toHaveAttribute("aria-current", "page");
    expect(menu.getByRole("button", { name: "Tier list" })).not.toHaveAttribute("aria-current");
    await userEvent.click(back);
    await open();
    await screen.findByRole("button", { name: "Retour à la sélection" });
    act(() => bridge.emit(over()));
    // La page lue reste ; plus rien ne mène à la Sélection, ni bouton, ni onglet, ni « Précédent ».
    expect(menu.getByRole("button", { name: "Tier list" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: /sélection/i })).toBeNull();
    expect(screen.getByRole("button", { name: /précédent/i })).toHaveAttribute("aria-disabled", "true");
  });

  it.each([
    ["champion choisi", { selection: null }],
    ["ARAM", { queueId: 450 }],
  ])("sélection finie pendant qu'on est dessus (%s) : l'Accueil, sans l'onglet", async (_, state) => {
    const bridge = renderDraft(inDraft(state));
    const nav = within(screen.getByRole("navigation", { name: "Navigation" }));
    expect(await nav.findByRole("button", { name: /^Sélection/ })).toHaveAttribute("aria-current", "page");
    act(() => bridge.emit(over()));
    expect(nav.queryByRole("button", { name: /^Sélection/ })).toBeNull();
    expect(nav.getByRole("button", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  });
});

describe("Sélection : mise en page du repère", () => {
  it("pas de bandeau de titre pendant la sélection : le titre reste lu, pas affiché", async () => {
    renderDraft(inDraft());
    expect(await screen.findByRole("heading", { level: 1, name: "Sélection" })).toHaveClass("sr-only");
    expect(screen.getByRole("main").querySelector(".dash-top")).toBeNull();
  });

  it("les deux équipes sont là avant d'avoir un champion", async () => {
    renderDraft(inDraft({ selection: null, stats: null, labels: null }));
    expect(await screen.findByRole("list", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Équipe adverse" })).toBeInTheDocument();
    expect(screen.getByText("Choisis un champion pour voir les runes et le build.")).toBeInTheDocument();
  });

  it("en sélection sans équipes lues : le dit", async () => {
    renderApp(sampleState({ lcu: "champ_select", selection: null, stats: null, labels: null }));
    expect(await screen.findByText("Sélection en cours : lecture des équipes…")).toBeInTheDocument();
  });

  it("le radar garde sa grille sans données", () => {
    const { container } = render(<Radar teams={null} />);
    const grid = container.querySelector("svg");
    expect(grid).toHaveAttribute("aria-hidden", "true");
    expect(grid!.querySelectorAll("polygon.grid")).toHaveLength(3);
    expect(grid!.querySelectorAll("text")).toHaveLength(5);
  });

  it("la pastille « en cours » est sur l'onglet Sélection, et seulement pendant la sélection", async () => {
    const bridge = renderDraft(inDraft());
    const nav = within(screen.getByRole("navigation", { name: "Navigation" }));
    expect(within(await nav.findByRole("button", { name: /^Sélection/ })).getByRole("img", { name: "Sélection en cours" })).toBeInTheDocument();
    act(() => bridge.emit(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null })));
    expect(screen.queryByRole("img", { name: "Sélection en cours" })).not.toBeInTheDocument();
    expect(nav.queryByRole("button", { name: "Sélection" })).toBeNull();
  });
});
