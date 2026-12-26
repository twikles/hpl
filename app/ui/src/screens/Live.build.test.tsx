import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDetails, sampleKit, sampleLiveGame, sampleState, sampleStats } from "../fixtures";
import type { ChampionStats } from "../generated/ChampionStats";
import type { LiveGame } from "../generated/LiveGame";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { Role } from "../generated/Role";
import { fakeBridge, type FakeBridge, openScreen } from "../testing";
import { REFRESH_MS } from "./Live";

const ROLES: Role[] = ["top", "jungle", "mid", "adc", "support"];
const base = sampleCatalog();
const ITEMS = [1055, 1056, 2003, 3089, 3102, 3135, 3157, 3165, 4645, 6655];
const catalog = { ...base, itemNames: Object.fromEntries(ITEMS.map((id) => [id, `Objet ${id}`])) };
const item = (id: number) => `Objet ${id}`;
/** Adversaire de voie : l'autre mid. */
const FOE = 157;

/** Moi (puuid-me) : Ahri, mid ; en face au mid : FOE. */
const game = (over: Partial<LiveGame> = {}, roles = true): LiveGame => {
  const base = sampleLiveGame();
  base.participants.forEach((p, i) => {
    if (roles) Object.assign(p, { role: ROLES[i % 5], roleSure: true });
    if (i === 2) p.championId = 103;
    if (i === 7) p.championId = FOE;
  });
  return { ...base, ...over };
};

const stats = (): ChampionStats => ({
  ...sampleStats(),
  coreVariants: [
    { value: [6655, 4645, 3089], games: 900, winRate: 0.56 },
    { value: [3089, 3157, 3135], games: 100, winRate: 0.49 },
  ],
});
const against = (): ChampionStats => ({
  ...sampleStats(),
  coreItems: { value: [3157, 3089, 3135], games: 80, winRate: 0.55 },
  coreVariants: [{ value: [3157, 3089, 3135], games: 80, winRate: 0.55 }],
  startItems: { value: [1055, 2003], games: 90, winRate: 0.5 },
  versus: { championId: FOE, games: 120 },
});
const duels = (): MatchupsResponse => ({
  championId: 103,
  role: "mid",
  patch: "26.24",
  fromPreviousPatch: false,
  bracket: "DIAMOND",
  bracketMax: null,
  games: 5000,
  matchups: [{ opponentId: FOE, games: 390, winRate: 0.528 }],
  best: [],
  worst: [],
});
const rows = (ids: [number, number][]) => ids.map(([value, games]) => ({ value, games, winRate: 0.5 }));

const mk = (live: LiveGame = game()) => {
  const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  b.getCatalog.mockResolvedValue(catalog);
  b.getLiveGame.mockResolvedValue(live);
  b.getChampionStats.mockImplementation((...args: unknown[]) => Promise.resolve(args[4] ? against() : stats()));
  b.getChampionDetails.mockResolvedValue(
    sampleDetails({
      games: 1000,
      // 6655 est dans le cœur ; 3102 sous le seuil (5 parties).
      itemSlots: [[], [], [], rows([[6655, 500], [3157, 300], [3135, 200], [3165, 100]]), rows([[3135, 90], [3165, 80], [3157, 70], [3102, 5]])],
    }),
  );
  b.getChampionKit.mockResolvedValue(sampleKit());
  b.getChampionMatchups.mockResolvedValue(duels());
  return b;
};

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await openScreen("En cours");
}
const builds = () => screen.findByRole("region", { name: "Builds" });
const START = "Départ";
const group = (name: string) => within(screen.getByRole("region", { name: "Builds" })).getByRole("group", { name });
const suites = () => within(screen.getByRole("region", { name: "Builds" })).getAllByRole("listitem").filter((li) => li.closest(".suites"));
const ranks = (name: string) => screen.getAllByRole("group", { name }).map((g) => within(g).queryAllByRole("button").map((b) => b.getAttribute("aria-label")));
const names = (name: string) => within(group(name)).getAllByRole("button").map((b) => b.getAttribute("aria-label"));

afterEach(() => vi.useRealTimers());

describe("En cours : les builds du champion joué", () => {
  it("en tête : le duel de voie et son winrate", async () => {
    await open(mk());
    const region = await builds();
    const duel = region.querySelector(".lx-hero")!;
    expect(within(region).getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
    expect(duel).toHaveTextContent("Mid");
    expect(duel).toHaveTextContent("vs");
    expect(duel).toHaveTextContent(catalog.championNames[FOE]!);
    expect(duel).toHaveTextContent(/52,8\s%/);
    expect(duel).toHaveTextContent("390 parties");
  });

  it("contre X d'abord, avec son portrait, puis les plus jouées ; rien à choisir", async () => {
    const bridge = mk();
    await open(bridge);
    await builds();
    const list = suites();
    // La suite habituelle aux mêmes objets que « contre X » n'est pas répétée.
    expect(list.map((r) => within(r).getAllByRole("button")[0]!.getAttribute("aria-label"))).toEqual([item(3157), item(6655)]);
    expect(list[0]).toHaveTextContent(`Contre ${catalog.championNames[FOE]}`);
    expect(list[0]).toHaveTextContent("80 parties");
    expect(list[1]).toHaveTextContent(/56\s%/);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(names(START)).toEqual([item(1055), item(2003)]);
    expect(bridge.getChampionStats).toHaveBeenCalledWith(103, "mid", expect.anything(), null, FOE);
  });

  it("voie lue en jeu : la bonne, sans rien à corriger ; ni « probable »", async () => {
    await open(mk());
    const region = await builds();
    expect(within(region).queryByRole("group", { name: "Rôle" })).toBeNull();
    expect(region.querySelector(".star-lane")).toHaveTextContent("Mid");
    expect(document.querySelector('.dr-team.mine [data-tip*="probable"]')).toBeNull();
  });

  it("voie devinée fausse (Yone dit Support) : corrigée d'un clic, le build et l'adversaire suivent", async () => {
    const guess = game();
    guess.participants.forEach((p) => delete p.roleSure);
    const [mid, me] = [guess.participants[4]!, guess.participants[2]!];
    [mid.role, me.role] = ["mid", "support"];
    const fixed = structuredClone(guess);
    [fixed.participants[4]!.role, fixed.participants[2]!.role] = ["support", "mid"];
    const bridge = mk(guess);
    await open(bridge);
    const roles = within(await builds()).getByRole("group", { name: "Rôle" });
    expect(within(roles).getByRole("button", { name: "Support" })).toHaveAttribute("aria-pressed", "true");
    bridge.getLiveGame.mockResolvedValue(fixed);
    await userEvent.click(within(roles).getByRole("button", { name: "Mid" }));
    expect(bridge.setLiveRole).toHaveBeenCalledWith(1, 100, 103, "mid");
    expect(await within(screen.getByRole("region", { name: "Builds" })).findByText(catalog.championNames[FOE]!)).toBeInTheDocument();
    await waitFor(() => expect(bridge.getChampionStats).toHaveBeenCalledWith(103, "mid", expect.anything(), null, FOE));
  });

  it("voie trop rare : le build de la voie habituelle, dit en deux mots, sans duel", async () => {
    const support = game();
    [support.participants[2]!.role, support.participants[4]!.role] = ["support", "mid"];
    const bridge = mk(support);
    await open(bridge);
    expect(await screen.findByText("Build Mid")).toBeInTheDocument();
    expect(bridge.getChampionMatchups).not.toHaveBeenCalled();
  });

  it("builds en Émeraude et plus, quel que soit mon rang ; un 5e rang vide se remplit à tous les rangs, et le dit", async () => {
    const bridge = mk();
    const emerald = sampleDetails({ games: 1000, itemSlots: [[], [], [], rows([[3157, 300]]), rows([[3157, 40], [3165, 6]])] });
    const every = sampleDetails({ games: 9000, itemSlots: [[], [], [], rows([[3135, 900]]), rows([[3157, 128], [3165, 48]])] });
    bridge.getChampionDetails.mockImplementation((_id, _role, tier) => Promise.resolve(tier === "ALL" ? every : emerald));
    await open(bridge);
    await builds();
    expect(bridge.getChampionStats.mock.calls.map((c) => c[2])).not.toContain("DIAMOND");
    // 3157 est déjà le 4e : seul 3165 reste, trop rare en Émeraude et plus.
    expect(ranks("4e")[1]).toEqual([item(3157)]);
    expect(ranks("5e")[1]).toEqual([item(3165)]);
    expect(screen.getAllByRole("group", { name: "5e" })[1]).toHaveTextContent("tous rangs");
    expect(screen.getAllByRole("group", { name: "4e" })[1]).not.toHaveTextContent("tous rangs");
  });

  it("une poignée de parties ne fait pas un taux", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockResolvedValue({ ...stats(), games: 12, coreVariants: [{ value: [6655, 4645, 3089], games: 1, winRate: 1 }] });
    await open(bridge);
    await builds();
    expect(suites()[0]).not.toHaveTextContent(/100\s%/);
    expect(suites()[0]).toHaveTextContent("1 partie");
  });

  it("sans matchup assez joué (pas de versus) : les suites habituelles seulement", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockResolvedValue(stats());
    await open(bridge);
    await builds();
    expect(suites()).toHaveLength(2);
    expect(screen.queryByText(/Contre /)).not.toBeInTheDocument();
  });

  it("après chaque core, rang par rang : sans les objets de ce core ni objet rare ; les plus achetés d'abord", async () => {
    await open(mk());
    await builds();
    expect(ranks("4e")).toEqual([[item(6655), item(3165)], [item(3157), item(3135)]]);
    // 3157, pris au 4e rang, ne revient pas au 5e.
    expect(ranks("5e")).toEqual([[item(3165)], [item(3135), item(3165)]]);
  });

  it("compétences : une par niveau, de 1 à 18, et l'ordre à monter en toutes lettres", async () => {
    await open(mk());
    const region = await builds();
    const levels = [...region.querySelectorAll(".bp-levels li")];
    expect(levels.map((l) => Number(l.querySelector("small")!.textContent))).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    const path = levels.map((l) => l.lastChild!.textContent);
    // Le chemin du serveur d'abord, tel quel ; la suite est complétée d'après l'ordre à monter.
    expect(path.slice(0, 11)).toEqual(sampleStats().skillPath.value);
    for (const key of path) expect(["Q", "W", "E", "R"]).toContain(key);
    expect(region.querySelector(".bp-levels")).toHaveAccessibleName(new RegExp(path.join(" ")));
    expect(within(region).getByRole("img", { name: `Ordre à monter : ${sampleStats().skillMaxOrder.join(", ")}` })).toBeInTheDocument();
  });

  it("chemin de compétences absent : l'ordre à monter, sans niveaux inventés", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockImplementation(() => Promise.resolve({ ...stats(), skillPath: { value: [], games: 0, winRate: 0 } }));
    await open(bridge);
    const region = await builds();
    expect(within(region).getByRole("img", { name: /^Ordre à monter/ })).toBeInTheDocument();
    expect(region.querySelector(".bp-levels")).toBeNull();
  });

  it("core dans l'ordre d'achat ; les bottes ne reviennent pas dans les objets au choix", async () => {
    const bridge = mk();
    const boots = stats().boots!.value;
    bridge.getChampionDetails.mockResolvedValue(sampleDetails({ games: 1000, itemSlots: [[], [], [], rows([[boots, 500], [3157, 300]]), rows([[boots, 400], [3165, 200]])] }));
    await open(bridge);
    await builds();
    expect([...suites()[1]!.querySelectorAll(".suite-items button")].map((b) => b.getAttribute("aria-label"))).toEqual([item(6655), item(4645), item(3089)]);
    expect(ranks("4e")).toEqual([[], [item(3157)]]);
    expect(ranks("5e")).toEqual([[item(3165)], [item(3165)]]);
  });

  it("l'actualisation ne redemande pas les builds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await builds();
    const asked = bridge.getChampionStats.mock.calls.length;
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    await vi.waitFor(() => expect(bridge.getLiveGame).toHaveBeenCalledTimes(2));
    expect(suites()).toHaveLength(2);
    expect(bridge.getChampionStats.mock.calls.length).toBe(asked);
  });

  it("voie adverse inconnue : ni duel ni « Contre X »", async () => {
    const bridge = mk(game({}, false));
    await open(bridge);
    const region = await builds();
    expect(region.querySelector(".lx-hero")).toHaveTextContent("Ahri");
    expect(region.querySelector(".lx-foe")).toBeNull();
    expect(screen.queryByText("Ton adversaire")).toBeNull();
    expect(bridge.getChampionStats.mock.calls.every((c) => !(c as unknown[])[4])).toBe(true);
    expect(screen.queryByText(/Contre /)).not.toBeInTheDocument();
  });

  it("autre carte que la Faille : les joueurs seulement, aucun build ni taux", async () => {
    const bridge = mk(game({ mapId: 12 }));
    await open(bridge);
    await screen.findByRole("region", { name: "Ton équipe" });
    expect(bridge.getChampionStats).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Builds" })).not.toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Partie en cours" })).not.toHaveTextContent("%");
  });

  it("partie pas encore vue par le serveur : builds du champion importé, sans adversaire", async () => {
    const bridge = mk();
    bridge.getLiveGame.mockRejectedValue("not_found");
    bridge.getCurrentPick.mockResolvedValue({ championId: 103, role: "mid" });
    await open(bridge);
    const region = await builds();
    expect(region.querySelector(".lx-foe")).toBeNull();
    // La grande image du champion, comme en Sélection.
    await vi.waitFor(() => expect(document.querySelector(".scene.wide img")).toHaveAttribute("src", expect.stringContaining("/centered/Ahri_0.jpg")));
    expect(screen.queryByRole("region", { name: "Ton équipe" })).not.toBeInTheDocument();
  });

  it("builds en panne : les joueurs restent, « Réessayer » sur le seul bloc des builds", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockRejectedValue("server");
    await open(bridge);
    const region = await builds();
    expect(screen.getByRole("region", { name: "Ton équipe" })).toBeInTheDocument();
    bridge.getChampionStats.mockResolvedValue(stats());
    await userEvent.click(await within(region).findByRole("button", { name: "Réessayer" }));
    await screen.findByRole("group", { name: "Core" });
    expect(suites()).toHaveLength(2);
  });

  it("les pourcentages disent ce qu'ils mesurent", async () => {
    await open(mk());
    const region = await builds();
    expect(suites()[1]).toHaveTextContent(/56\s%/);
    expect(region.querySelector(".lx-foe")).toHaveTextContent(/52,8\s%/);
  });

});
