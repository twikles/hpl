import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDetails, sampleKit, sampleLiveDetails, sampleLiveGame, sampleState, sampleStats } from "../fixtures";
import type { ChampionStats } from "../generated/ChampionStats";
import type { LiveGame } from "../generated/LiveGame";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { Role } from "../generated/Role";
import { fakeBridge, type FakeBridge } from "../testing";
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
  b.getLivePlayers.mockResolvedValue(sampleLiveDetails());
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
  await userEvent.click(await screen.findByRole("button", { name: "En cours" }));
}
const builds = () => screen.findByRole("region", { name: "Builds" });
const group = (name: string) => within(screen.getByRole("region", { name: "Builds" })).getByRole("group", { name });
const names = (name: string) => within(group(name)).getAllByRole("button").map((b) => b.getAttribute("aria-label"));

afterEach(() => vi.useRealTimers());

describe("En cours : les builds du champion joué", () => {
  it("en tête : le duel de voie et son winrate", async () => {
    await open(mk());
    const region = await builds();
    const duel = region.querySelector(".lv-duel")!;
    expect(duel).toHaveTextContent("Ahri");
    expect(duel).toHaveTextContent("Mid");
    expect(duel).toHaveTextContent("VS");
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
    expect(tabs[0]).toHaveTextContent(item(6655));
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
    const start = names("Départ");
    expect(names("Objets principaux")).toEqual([item(6655), item(4645), item(3089)]);
    const [, second, versus] = screen.getAllByRole("tab");
    await userEvent.click(second!);
    expect(names("Objets principaux")).toEqual([item(3089), item(3157), item(3135)]);
    expect(names("Départ")).toEqual(start);
    await userEvent.click(versus!);
    expect(names("Départ")).toEqual([item(1055), item(2003)]);
  });

  it("grille des compétences : chaque niveau dans une seule ligne", async () => {
    await open(mk());
    await builds();
    const rows = within(screen.getByRole("table", { name: "Compétences par niveau" })).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector("th")!.textContent)).toEqual(["Q", "W", "E", "R"]);
    const levels = rows.flatMap((r) => [...r.querySelectorAll("td")].map((c) => c.textContent).filter(Boolean));
    expect(levels.map(Number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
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

  it("voie adverse inconnue : ni « VS » ni « Contre X »", async () => {
    const bridge = mk(game({}, false));
    await open(bridge);
    const region = await builds();
    expect(region.querySelector(".lv-duel")).not.toHaveTextContent("VS");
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
    expect(region.querySelector(".lv-duel")).not.toHaveTextContent("VS");
    expect(screen.getByText(/pas encore visible/)).toBeInTheDocument();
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

  it("les pourcentages sont nommés « Winrate » à l'écran", async () => {
    await open(mk());
    const region = await builds();
    expect(screen.getAllByRole("tab")[0]!.querySelector(".lv-unit")).toHaveTextContent("Winrate");
    expect(region.querySelector(".lv-duel .lv-unit")).toHaveTextContent("Winrate");
  });

  it("joueur masqué ou bot : ni rang ni maîtrise", async () => {
    await open(mk());
    const red = await screen.findByRole("region", { name: "En face" });
    for (const who of ["Joueur masqué", "Bot"]) {
      const row = within(red).getByText(who).closest("li")!;
      expect(row.querySelector(".lv-rank")!.textContent).toBe("");
      expect(row.querySelector(".live-rank")).toBeNull();
      expect(row.querySelector(".live-mastery")).toBeNull();
    }
  });

  it("aucune phrase ni étiquette sur les joueurs : elles ne sont plus demandées", async () => {
    const bridge = mk();
    await open(bridge);
    await builds();
    expect(bridge.getLiveTags).not.toHaveBeenCalled();
  });
});
