import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleDraft, sampleLabels, sampleSettings, sampleState, sampleStats, sampleTierlist, tierEntry } from "../fixtures";
import type { AppState } from "../generated/AppState";
import { fakeBridge, type FakeBridge, settingsPage } from "../testing";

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
  await settingsPage("Sélection", { advanced: true });
  return screen.findByText((c) => c.endsWith(text) && c.startsWith("patch "));
};

const importButton = () => screen.getByRole("button", { name: "Importer runes, sorts et objets" });

describe("Sélection", () => {
  it("renders the champion, its stats and an enabled import button", async () => {
    const bridge = renderApp(sampleState());
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
    expect(screen.getByText("rôle assigné : Mid")).toBeInTheDocument();
    expect(screen.getAllByText("Électrocution").some((e) => !e.closest("[aria-hidden]"))).toBe(true);
    expect(screen.getByRole("button", { name: "Compagnon de Luden" })).toBeInTheDocument();
    expect(screen.queryByText("11 min")).toBeNull();
    expect(importButton()).toBeEnabled();
    await userEvent.click(importButton());
    expect(bridge.importNow).toHaveBeenCalledTimes(1);
  });

  it("settings show the patch and the rank bracket actually used", async () => {
    const stats = { ...sampleState().stats!, bracket: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "PLATINUM" }), sampleSettings(), "settings");
    // The tier list's bracket; the build in champ select has its own.
    expect(await current("patch 26.24 · EUW · platine+")).toBeInTheDocument();
    cleanup();
    // No stats yet: the bracket that will be requested.
    renderApp(sampleState({ phase: "idle", stats: null, loading: true, bracket: "ALL" }), sampleSettings(), "settings");
    expect(await current("· EUW · tous")).toBeInTheDocument();
  });

  it("settings show the Auto range (own tier and the one above)", async () => {
    const stats = { ...sampleState().stats!, bracket: "SILVER" as const, bracketMax: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "SILVER", bracketMax: "GOLD" }), sampleSettings(), "settings");
    expect(await current("· EUW · argent–or")).toBeInTheDocument();
  });

  it("shows no-data message and disables import", () => {
    renderApp(sampleState({ stats: null, statsError: "no_data" }));
    expect(screen.getByText("Pas assez de parties.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importer runes, sorts et objets" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
  });

  it.each([
    ["unreachable", "Serveur injoignable. Vérifie l'adresse dans Réglages."],
    ["unauthorized", "Clé d'accès refusée par le serveur."],
    ["server", "Erreur du serveur."],
  ] as const)("shows the %s error", (kind, text) => {
    renderApp(sampleState({ stats: null, statsError: kind }));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importer runes, sorts et objets" })).not.toBeInTheDocument();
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
    expect(screen.getAllByText("Inconnu").filter((e) => !e.closest("[aria-hidden]"))).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: "Inconnu" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/#(8112|6655)/);
  });

  it("flags previous-patch and low-data stats", () => {
    const s = sampleState();
    s.stats = { ...s.stats!, fromPreviousPatch: true, lowData: true };
    renderApp(s);
    expect(screen.getByText(/Patch précédent/)).toBeInTheDocument();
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
    expect(timer).toHaveTextContent("Début dans");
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
  });

  it("estimation : un seul camp connu garde son pourcentage, l'autre n'a pas de chiffre", async () => {
    const draft = sampleDraft();
    renderDraft(inDraft({ draft: { ...draft, enemies: draft.enemies.map((p, i) => (i < 2 ? p : { ...p, championId: 0 })) } }));
    const side = (name: string) => screen.getByRole("list", { name }).closest("section")!;
    await screen.findByRole("list", { name: "Ton équipe" });
    await vi.waitFor(() => expect(side("Ton équipe")).toHaveTextContent(/53,0\s%/));
    expect(side("Équipe adverse")).not.toHaveTextContent("%");
  });

  it("pendant le choix : la moyenne de chaque équipe en tête de colonne, rien d'autre", async () => {
    renderDraft(inDraft({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK" }) }));
    for (const name of ["Ton équipe", "Équipe adverse"])
      expect((await screen.findByRole("list", { name })).closest("section")!.querySelector("header")).toHaveTextContent(/\d+,\d\s%/);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("équipes visibles avant d'avoir un champion", async () => {
    renderDraft(inDraft({ selection: null, stats: null, labels: null }));
    expect(await screen.findByRole("list", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByText("Choisis un champion.")).toBeInTheDocument();
  });
});

describe("Sélection : builds, sorts et objets", () => {
  /** Un ancien serveur : l'ordre d'achat à part, et la suite importée pas en tête. */
  const suites = () => {
    const s = sampleStats();
    s.games = 10_000;
    s.coreVariants = [
      { value: [3089, 6655, 3157], games: 5000, winRate: 0.49 },
      { value: s.coreItems.value, games: 4210, winRate: 0.561 },
      { value: [...s.coreItems.value].reverse(), games: 300, winRate: 0.5 },
      { value: [3157, 3089, 3135], games: 40, winRate: 0.9 },
    ];
    return s;
  };
  const rows = async () => within(await screen.findByRole("list", { name: "Builds" })).getAllByRole("listitem");
  const first = (row: HTMLElement) => within(row).getAllByRole("button").filter((b) => !b.classList.contains("suite-pick"))[0];

  it("trois suites visibles, celle qui s'importe d'abord, la première choisie, sans doublon", async () => {
    renderDraft(inDraft({ stats: suites() }));
    const list = await rows();
    expect(list).toHaveLength(3);
    expect(first(list[0]!)).toHaveAccessibleName("Compagnon de Luden");
    expect(list[0]).toHaveTextContent(/56\s%/);
    // Un seul pourcentage : les victoires, et leurs parties à côté ; la part au survol.
    expect(list[0]).toHaveTextContent(/4\s210 parties/);
    expect(list[0]!.querySelector(".suite-rate")!.textContent!.match(/%/g)).toHaveLength(1);
    expect(list[0]!.querySelector(".suite-rate")).toHaveAttribute("data-tip", expect.stringMatching(/42\s% joué/));
    expect(first(list[1]!)).toHaveAccessibleName("Coiffe de Rabadon");
    expect(within(list[0]!).getByRole("button", { name: "Build 1 : Dans l'overlay" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(/Contre /)).toBeNull();
    // Sous 50 parties, le taux est discret et dit indicatif.
    expect(list[2]!.querySelector("b")).toHaveClass("thin");
    expect(list[2]!.querySelector("[data-tip]")).toHaveAttribute("data-tip", expect.stringContaining("indicatif"));
  });

  it("contre un adversaire : sa suite en tête avec son portrait, sa part comptée sur ses parties", async () => {
    const s = suites();
    s.coreVariants = [{ value: s.coreItems.value, games: 60, winRate: 0.55 }, s.coreVariants![0]!];
    s.versus = { championId: 238, games: 120 };
    renderDraft(inDraft({ stats: s }));
    const [duel, usual] = await rows();
    expect(duel!.querySelector(".suite-rate")).toHaveAttribute("data-tip", expect.stringMatching(/50\s% joué/));
    expect(duel).toHaveTextContent(/Contre /);
    expect(duel!.querySelector(".suite-foe")).not.toBeNull();
    expect(usual!.querySelector(".suite-rate")).toHaveAttribute("data-tip", expect.stringMatching(/50\s% joué/));
    expect(usual!.querySelector(".suite-foe")).toBeNull();
  });

  it("suite importée sans chiffres connus : montrée sans taux inventé", async () => {
    const s = suites();
    s.coreVariants = s.coreVariants!.slice(0, 1);
    renderDraft(inDraft({ stats: s }));
    const list = await rows();
    expect(first(list[0]!)).toHaveAccessibleName("Compagnon de Luden");
    expect(list[0]).not.toHaveTextContent("%");
  });

  it("build choisi sur la fiche : c'est le sien qui est en tête", async () => {
    const s = suites();
    const page = s.runes.value;
    s.builds = [
      { runes: page, core: s.coreItems.value, games: 4210, winRate: 0.561 },
      { runes: page, core: [3089, 6655, 3157], games: 900, winRate: 0.49 },
    ];
    renderDraft(inDraft({ stats: s, buildChoice: { runes: 1, core: 1, page: 0 } }));
    expect(first((await rows())[0]!)).toHaveAccessibleName("Coiffe de Rabadon");
  });

  it("serveur sans builds : pas de liste à une ligne, le build qui sera importé", async () => {
    renderDraft(inDraft());
    await screen.findByRole("region", { name: "Champion" });
    expect(screen.queryByRole("list", { name: "Builds" })).not.toBeInTheDocument();
    expect(document.querySelector(".bp-page .key")).toHaveTextContent("Électrocution");
    expect(within(screen.getByRole("group", { name: "Core" })).getAllByRole("button")[0]).toHaveAccessibleName("Compagnon de Luden");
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
});

describe("Sélection : places réservées et serveur absent", () => {
  it("sans données, les équipes restent et l'erreur prend la place du build", async () => {
    renderDraft(inDraft({ stats: null, statsError: "unreachable" }), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] })));
    expect((await screen.findByRole("list", { name: "Ton équipe" })).closest("section")).toHaveTextContent("Il faut 3 champions choisis par équipe pour comparer");
    expect(within(screen.getByRole("region", { name: "Champion" })).getByRole("alert")).toHaveTextContent("Serveur injoignable");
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
    expect(screen.queryByText("Import indisponible")).toBeNull();
  });
});

describe("Sélection et En cours : repères hors partie", () => {
  const over = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null });
  beforeEach(() => localStorage.clear());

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
    expect(screen.getByText("Choisis un champion.")).toBeInTheDocument();
  });

  it("en sélection sans équipes lues : le dit", async () => {
    renderApp(sampleState({ lcu: "champ_select", selection: null, stats: null, labels: null }));
    expect(await screen.findByText("Lecture des équipes…")).toBeInTheDocument();
  });


  it("l'onglet Sélection n'existe que pendant la sélection, avec son dessin", async () => {
    const bridge = renderDraft(inDraft());
    const nav = within(screen.getByRole("navigation", { name: "Navigation" }));
    expect((await nav.findByRole("button", { name: "Sélection" })).querySelector("svg")).not.toBeNull();
    act(() => bridge.emit(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null })));
    expect(nav.queryByRole("button", { name: "Sélection" })).toBeNull();
  });
});

it("choisir une suite d'objets la signale au cœur sans toucher aux runes ni importer", async () => {
  const stats = sampleStats();
  stats.coreVariants = [
    { value: stats.coreItems.value, games: 400, winRate: 0.56 },
    { value: [3089, 3157, 4645], games: 200, winRate: 0.5 },
  ];
  const bridge = fakeBridge(sampleState({ stats }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  const picks = await screen.findAllByRole("button", { name: /(Choisir|Dans l'overlay)$/ });
  // Un clic n'importe où sur la ligne suffit.
  await userEvent.click(picks[1]!.closest("li")!);
  expect(bridge.chooseBuild).toHaveBeenCalledTimes(1);
  expect(bridge.chooseBuild).toHaveBeenCalledWith(0, 2, 0);
  expect(bridge.importNow).not.toHaveBeenCalled();
});

it("choisir une page de runes la signale au cœur sans toucher aux objets ni importer", async () => {
  const stats = sampleStats();
  const page = (key: number) => ({ value: { ...stats.runes.value, perkIds: [key, ...stats.runes.value.perkIds.slice(1)] }, games: 400, winRate: 0.5 });
  stats.runeVariants = [page(8214), page(8229), page(8128)];
  const bridge = fakeBridge(sampleState({ stats }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  const picks = within(await screen.findByRole("group", { name: "Pages de runes au choix" })).getAllByRole("button");
  expect(picks).toHaveLength(3);
  await userEvent.click(picks[1]!);
  expect(bridge.chooseBuild).toHaveBeenCalledWith(0, 0, 1);
  expect(bridge.importNow).not.toHaveBeenCalled();
});
