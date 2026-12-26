import { act, render, screen, within } from "@testing-library/react";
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
    if (roles) p.role = ROLES[i % 5];
    if (i === 2) p.championId = 103;
    if (i === 7) p.championId = FOE;
  });
  return { ...base, ...over };
};

const stats = (): ChampionStats => ({
  ...sampleStats(),
  builds: [
    // Dans le désordre : le plus joué passe devant.
    { runes: sampleStats().runes.value, core: [3089, 3157, 3135], games: 100, winRate: 0.49 },
    { runes: sampleStats().runes.value, core: [6655, 4645, 3089], games: 900, winRate: 0.56 },
  ],
});
const against = (): ChampionStats => ({
  ...sampleStats(),
  coreItems: { value: [3157, 3089, 3135], games: 80, winRate: 0.55 },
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
const [START, CORE] = ["Au départ", "Puis, dans l'ordre"];
const group = (name: string) => within(screen.getByRole("region", { name: "Builds" })).getByRole("group", { name });
const names = (name: string) => within(group(name)).getAllByRole("button").map((b) => b.getAttribute("aria-label"));

afterEach(() => vi.useRealTimers());

describe("En cours : les builds du champion joué", () => {
  it("en tête : le duel de voie et son winrate", async () => {
    await open(mk());
    const region = await builds();
    const duel = region.querySelector(".lx-hero")!;
    expect(within(region).getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
    expect(duel).toHaveTextContent("Mid");
    expect(duel).toHaveTextContent("contre");
    expect(duel).toHaveTextContent(catalog.championNames[FOE]!);
    expect(duel).toHaveTextContent(/52,8\s%/);
    expect(duel).toHaveTextContent("390 parties");
  });

  it("onglets du plus joué au moins joué, le premier choisi, puis « Contre X »", async () => {
    const bridge = mk();
    await open(bridge);
    await builds();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    // Même rune maîtresse sur les deux builds : le premier objet les distingue.
    expect(tabs[0]).toHaveTextContent("Le plus joué");
    expect(tabs[0]).toHaveTextContent(item(6655));
    expect(tabs[1]).toHaveTextContent(item(3089));
    expect(tabs[0]).toHaveTextContent(/56,0\s%/);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[2]).toHaveTextContent(`Contre ${catalog.championNames[FOE]}`);
    expect(tabs[2]).toHaveTextContent("120 parties");
    expect(bridge.getChampionStats).toHaveBeenCalledWith(103, "mid", expect.anything(), null, FOE);
  });

  it("sans matchup assez joué (pas de versus) : pas d'onglet « Contre X »", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockResolvedValue(stats());
    await open(bridge);
    await builds();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByText(/Contre /)).not.toBeInTheDocument();
  });

  it("4e et 5e objet : ni doublon du cœur ni objet rare ; 2 puis 3 choix au plus", async () => {
    await open(mk());
    await builds();
    expect(names("4e objet")).toEqual([item(3157), item(3135)]);
    expect(names("5e objet")).toEqual([item(3135), item(3165), item(3157)]);
  });

  it("changer d'onglet change le cœur, pas le départ ni les compétences ; « Contre X » a les siens", async () => {
    await open(mk());
    await builds();
    const start = names(START);
    expect(names(CORE)).toEqual([item(6655), item(4645), item(3089)]);
    const [, second, versus] = screen.getAllByRole("tab");
    await userEvent.click(second!);
    expect(names(CORE)).toEqual([item(3089), item(3157), item(3135)]);
    expect(names(START)).toEqual(start);
    await userEvent.click(versus!);
    expect(names(START)).toEqual([item(1055), item(2003)]);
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
    const order = within(region).getByRole("list", { name: "Ordre à monter" });
    expect(within(order).getAllByRole("listitem").map((l) => l.querySelector("kbd")!.textContent)).toEqual(sampleStats().skillMaxOrder);
    expect(within(order).getAllByRole("listitem").map((l) => l.querySelector("small")!.textContent)).toEqual(["en premier", "ensuite", "en dernier"]);
  });

  it("chemin de compétences absent : l'ordre à monter, sans niveaux inventés", async () => {
    const bridge = mk();
    bridge.getChampionStats.mockImplementation(() => Promise.resolve({ ...stats(), skillPath: { value: [], games: 0, winRate: 0 } }));
    await open(bridge);
    const region = await builds();
    expect(within(region).getByRole("list", { name: "Ordre à monter" })).toBeInTheDocument();
    expect(region.querySelector(".bp-levels")).toBeNull();
  });

  it("trois builds : chaque onglet a son nom", async () => {
    const bridge = mk();
    const three = stats();
    three.builds = [...three.builds, { ...three.builds[0]!, core: [3089, 3135, 3157], games: 50 }];
    bridge.getChampionStats.mockResolvedValue(three);
    await open(bridge);
    await builds();
    expect(screen.getAllByRole("tab").map((x) => x.querySelector("strong")!.textContent)).toEqual(["Le plus joué", "2e plus joué", "3e plus joué"]);
  });

  it("objets nommés dans l'ordre d'achat ; les bottes ne reviennent pas dans les objets au choix", async () => {
    const bridge = mk();
    const boots = stats().boots!.value;
    bridge.getChampionDetails.mockResolvedValue(sampleDetails({ games: 1000, itemSlots: [[], [], [], rows([[boots, 500], [3157, 300]]), rows([[boots, 400], [3165, 200]])] }));
    await open(bridge);
    await builds();
    expect([...group(CORE).querySelectorAll(".lx-step > span:last-child")].map((e) => e.textContent)).toEqual([`1 ${item(6655)}`, `2 ${item(4645)}`, `3 ${item(3089)}`]);
    expect(names("4e objet")).toEqual([item(3157)]);
    expect(names("5e objet")).toEqual([item(3165)]);
  });

  it("onglets au clavier ; le choix survit à l'actualisation, sans redemander les builds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    await open(bridge);
    await builds();
    screen.getAllByRole("tab")[0]!.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getAllByRole("tab")[1]).toHaveAttribute("aria-selected", "true");
    const asked = bridge.getChampionStats.mock.calls.length;
    await act(async () => void vi.advanceTimersByTime(REFRESH_MS));
    await vi.waitFor(() => expect(bridge.getLiveGame).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole("tab")[1]).toHaveAttribute("aria-selected", "true");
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
    expect(screen.getByRole("status")).toHaveTextContent("Les autres joueurs s'affichent ici dès que la partie est visible.");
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
    expect(await screen.findAllByRole("tab")).toHaveLength(2);
  });

  it("les pourcentages disent ce qu'ils mesurent", async () => {
    await open(mk());
    const region = await builds();
    expect(screen.getAllByRole("tab")[0]).toHaveTextContent(/56,0\s% de victoires/);
    expect(region.querySelector(".lx-foe")).toHaveTextContent(/Ahri gagne 52,8\s% de ces duels/);
  });

});
