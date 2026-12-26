import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleMatch, sampleHistory, withScores } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import { fakeBridge } from "../../testing";
import Figures from "../../scene/Figures";
import { useRecentWindow } from "./useRecentWindow";
import { championTable } from "./profile-data";
import { average, buildTiles, gamesOf, perGame, type Game, type MetricId } from "./tiles-format";

const game = (over: Partial<Game> = {}): Game => ({
  kills: 5,
  deaths: 2,
  assists: 5,
  cs: 200,
  damage: 20000,
  gold: 9000,
  vision: 30,
  durationS: 1200,
  teamKills: 20,
  teamDamage: 80000,
  score: null,
  ...over,
});

describe("calcul des tuiles", () => {
  it("KP, part des dégâts, CS/min et dégâts/min d'une partie", () => {
    const g = game();
    expect(perGame("kp", g)).toBeCloseTo(0.5);
    expect(perGame("dmgShare", g)).toBeCloseTo(0.25);
    expect(perGame("csMin", g)).toBeCloseTo(10);
    expect(perGame("dmgMin", g)).toBeCloseTo(1000);
    expect(perGame("kda", g)).toBeCloseTo(5);
  });

  it("des parties de durées différentes : total sur total, le même chiffre que le tableau par champion", () => {
    const short = { ...sampleMatch(0), matchId: "EUW1_1", durationS: 900 };
    const long = { ...sampleMatch(0), matchId: "EUW1_2", durationS: 2700 };
    const withCs = (m: typeof short, cs: number) => ({ ...m, remake: false, participants: m.participants.map((p) => (p.puuid === ME_PUUID ? { ...p, cs } : p)) });
    const matches = [withCs(short, 60), withCs(long, 360)];
    const games = gamesOf(matches, ME_PUUID);
    expect(average("csMin", games)).toBeCloseTo(7);
    expect(average("csMin", games)).toBeCloseTo(championTable(matches, undefined, ME_PUUID).all.csMin);
    expect(average("kp", [game({ kills: 1, assists: 1, teamKills: 4 }), game({ kills: 6, assists: 6, teamKills: 36 })])).toBeCloseTo(14 / 40);
  });

  it("or/min et vision/min ; vision inconnue sur une partie stockée sans données de vision", () => {
    expect(perGame("goldMin", game())).toBeCloseTo(450);
    expect(perGame("visionMin", game())).toBeCloseTo(1.5);
    expect(perGame("visionMin", game({ vision: null }))).toBeNull();
    const m = sampleMatch(0);
    expect(gamesOf([m], ME_PUUID)[0]!.vision).toBe(m.participants.find((p) => p.puuid === ME_PUUID)!.visionScore);
    const old = { ...m, participants: m.participants.map((p) => ({ ...p, visionScore: 0, wardsPlaced: 0, wardsKilled: 0, controlWardsPlaced: 0 })) };
    expect(gamesOf([old], ME_PUUID)[0]!.vision).toBeNull();
  });

  it("KDA à 0 mort : le dénominateur vaut 1, jamais de division par zéro", () => {
    const g = game({ kills: 4, assists: 6, deaths: 0 });
    expect(perGame("kda", g)).toBe(10);
    expect(average("kda", [g, g])).toBe(20);
  });

  it("équipe sans kill ou sans dégâts : pas de valeur plutôt qu'une division par zéro", () => {
    expect(perGame("kp", game({ teamKills: 0 }))).toBeNull();
    expect(perGame("dmgShare", game({ teamDamage: 0 }))).toBeNull();
  });

  it("le KDA moyen est celui des totaux", () => {
    expect(average("kda", [game({ kills: 10, assists: 0, deaths: 0 }), game({ kills: 0, assists: 0, deaths: 5 })])).toBeCloseTo(2);
  });

  it("écarte les remakes et les parties sans le joueur", () => {
    const ms = [sampleMatch(0), sampleMatch(6), { ...sampleMatch(1), participants: [] }];
    expect(gamesOf(ms, ME_PUUID)).toHaveLength(1);
  });

  it("moins de 3 parties : aucune tuile", () => {
    expect(buildTiles([game(), game()])).toEqual([]);
  });

  it("tuile masquée sous 3 valeurs de la métrique, même avec beaucoup de parties", () => {
    const games = Array.from({ length: 10 }, (_, i) => game({ score: i < 2 ? 70 : null }));
    expect(buildTiles(games).some((x) => x.id === "score")).toBe(false);
    const three = Array.from({ length: 10 }, (_, i) => game({ score: i < 3 ? 70 : null }));
    expect(buildTiles(three).some((x) => x.id === "score")).toBe(true);
  });

  it("écart : les 5 dernières contre les parties précédentes, sans les inclure", () => {
    // 5 récentes à KDA 20, 3 précédentes à KDA 5 : écart exact 15 (la moyenne des 8 donnerait moins).
    const recent = Array.from({ length: 5 }, () => game({ kills: 20, assists: 0, deaths: 1 }));
    const prior = Array.from({ length: 3 }, () => game({ kills: 5, assists: 0, deaths: 1 }));
    const kda = buildTiles([...recent, ...prior]).find((x) => x.id === "kda")!;
    expect(kda.delta).toBeCloseTo(15);
    expect(kda.priorCount).toBe(3);
    // Série de la plus ancienne à la plus récente.
    expect(kda.series.at(-1)).toBe(20);
    expect(kda.series[0]).toBe(5);
  });

  it("écart masqué sans au moins 3 parties précédentes", () => {
    const five = Array.from({ length: 7 }, () => game());
    expect(buildTiles(five).every((x) => x.delta === null)).toBe(true);
    expect(buildTiles(Array.from({ length: 8 }, () => game()))[0]!.delta).toBe(0);
  });
});

const bridge = () => fakeBridge(null);
const hook = (b: ReturnType<typeof bridge>, puuid = ME_PUUID) =>
  renderHook(({ puuid }) => useRecentWindow(puuid), {
    initialProps: { puuid },
    wrapper: ({ children }) => <BridgeContext.Provider value={b}>{children}</BridgeContext.Provider>,
  });

describe("fenêtre des dernières parties", () => {
  it("charge deux pages de toutes les files, la première une seule fois", async () => {
    const b = bridge();
    const { result } = hook(b);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(b.getHistory.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [0, null],
      [20, null],
    ]);
  });

  it("une partie jouée entre les deux pages n'est pas comptée deux fois", async () => {
    const b = bridge();
    const scoresFor = (m: ReturnType<typeof sampleMatch>) => ({ matchId: m.matchId, players: [] });
    b.getHistory.mockImplementation((puuid, start) => {
      // La seconde page recommence une partie plus tôt : tout a glissé d'un cran.
      const page = sampleHistory(start ? start - 1 : 0, puuid);
      return Promise.resolve({ ...page, scores: page.matches.map(scoresFor) });
    });
    const { result } = hook(b);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const got = result.current.status === "ready" ? result.current : null;
    expect(new Set(got!.matches.map((m) => m.matchId)).size).toBe(got!.matches.length);
    expect(got!.scores).toHaveLength(got!.matches.length);
  });

  it("échec puis nouvel essai", async () => {
    const b = bridge();
    b.getHistory.mockRejectedValueOnce("unreachable");
    const { result } = hook(b);
    await waitFor(() => expect(result.current.status).toBe("failed"));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("ignore la réponse d'un compte quitté", async () => {
    const b = bridge();
    const pending: Record<string, (p: HistoryPage) => void> = {};
    b.getHistory.mockImplementation((puuid) => new Promise<HistoryPage>((r) => (pending[puuid] = r)));
    const { result, rerender } = hook(b, "p-old");
    rerender({ puuid: "p-new" });
    await act(async () => pending["p-new"]!({ ...sampleHistory(0, "p-new"), hasMore: false }));
    await act(async () => pending["p-old"]!({ puuid: "p-old", start: 0, matches: [], hasMore: false, scores: [], average: null }));
    expect(result.current.status === "ready" && result.current.matches.length).toBe(20);
  });
});

describe("tuiles", () => {
  const all: MetricId[] = ["kda", "score", "kp", "csMin", "dmgMin", "dmgShare", "goldMin", "visionMin"];
  const grid = (history: HistoryPage) => render(<Figures ids={all} tiles={buildTiles(gamesOf(history.matches, ME_PUUID, history.scores))} />).container.querySelector("dl")!;

  it("huit mesures avec valeur, nom complet au survol et écart en texte", () => {
    const list = grid(withScores(sampleHistory(0, ME_PUUID)));
    expect(list).toHaveAttribute("aria-label", "Statistiques récentes");
    expect(list.querySelectorAll("dd")).toHaveLength(8);
    for (const dd of list.querySelectorAll("dd")) expect(dd).toHaveTextContent(/\d/);
    for (const name of ["Note", "Or/min", "Vision/min"]) expect(within(list).getByText(name)).toBeInTheDocument();
    expect(within(list).getByText("CS/min")).toHaveAttribute("data-tip", "CS par minute");
    expect(within(list).getAllByText(/5 dernières, vs les \d+ d'avant/).length).toBeGreaterThan(0);
  });

  it("ancien serveur sans champ scores : le score reste à sa place, sans chiffre", () => {
    const { scores: _s, average: _a, ...old } = sampleHistory(0, ME_PUUID);
    grid(old as HistoryPage);
    expect(screen.getByText("Note").closest("div")).toHaveTextContent("—");
  });
});

describe("écart d'une tuile", () => {
  it("dit la baisse par la couleur et par le signe", () => {
    render(<Figures ids={["kda"]} tiles={[{ id: "kda", value: 2, delta: -0.5, priorCount: 7, series: [2, 1] }]} />);
    const delta = document.querySelector("dd small")!;
    expect(delta).toHaveClass("down");
    expect(delta).toHaveTextContent("\u22120,50");
  });
});
