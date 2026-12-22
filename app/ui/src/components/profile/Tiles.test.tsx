import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleHistory, sampleMatch, withScores } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import { fakeBridge } from "../../testing";
import { FiltersProvider } from "../../filters";
import Tiles from "./Tiles";
import { average, buildTiles, gamesOf, perGame, type Game } from "./tiles-format";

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

const wrap = (bridge: ReturnType<typeof fakeBridge>, puuid = ME_PUUID) =>
  render(
    <BridgeContext.Provider value={bridge}>
      <FiltersProvider resetKey={0}>
        <Tiles puuid={puuid} />
      </FiltersProvider>
    </BridgeContext.Provider>,
  );
const bridge = () => fakeBridge(null);

describe("tuiles", () => {
  it("affiche sept tuiles sur 28 parties (deux pages) avec valeurs en texte", async () => {
    const b = bridge();
    wrap(b);
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
    expect(b.getHistory.mock.calls.filter((c) => c[1] === 0 && c[2] === null)).toHaveLength(1);
    expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, null);
    expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 20, null);
    expect(within(list).getByText(/CS par minute, de la plus ancienne à la plus récente/)).toBeInTheDocument();
    expect(within(list).getAllByText(/tes 5 dernières, vs ta moyenne des 2\d précédentes/).length).toBeGreaterThan(0);
  });

  it("le filtre de file relance la requête avec la file choisie", async () => {
    const b = bridge();
    wrap(b);
    await screen.findByRole("list");
    await userEvent.selectOptions(screen.getByLabelText("File"), "aram");
    await waitFor(() => expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, 450));
    expect(screen.getByLabelText("File")).toHaveValue("aram");
  });

  it("la file Normale couvre 400 et 430, fusionnées", async () => {
    const b = bridge();
    wrap(b);
    await screen.findByRole("list");
    await userEvent.selectOptions(screen.getByLabelText("File"), "normal");
    await waitFor(() => {
      expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, 400);
      expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, 430);
    });
  });

  it("file avec moins de 3 parties : message, filtre conservé", async () => {
    const b = bridge();
    b.getHistory.mockImplementation((puuid, _s, queue) =>
      Promise.resolve<HistoryPage>(
        queue === 450 ? { puuid, start: 0, matches: [sampleMatch(0)], hasMore: false, scores: [], average: null } : sampleHistory(0, puuid),
      ),
    );
    wrap(b);
    await screen.findByRole("list");
    await userEvent.selectOptions(screen.getByLabelText("File"), "aram");
    expect(await screen.findByText(/Pas assez de parties dans cette file/)).toBeInTheDocument();
    expect(screen.getByLabelText("File")).toBeInTheDocument();
  });

  it("section masquée sans filtre quand il y a moins de 3 parties", async () => {
    const b = bridge();
    b.getHistory.mockResolvedValue({ puuid: ME_PUUID, start: 0, matches: [sampleMatch(0)], hasMore: false, scores: [], average: null });
    const { container } = wrap(b);
    await waitFor(() => expect(b.getHistory).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("le filtre résultat s'applique aux tuiles : seules les défaites comptent, filtre conservé", async () => {
    const b = bridge();
    wrap(b);
    await screen.findByRole("list");
    await userEvent.selectOptions(screen.getByLabelText("Résultat"), "loss");
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Résultat")).toHaveValue("loss");
  });

  it("historique en échec : alerte puis nouvel essai", async () => {
    const b = bridge();
    b.getHistory.mockRejectedValueOnce("unreachable");
    wrap(b);
    expect(await screen.findByRole("alert")).toHaveTextContent("Statistiques indisponibles");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("list")).toBeInTheDocument();
  });

  it("ignore la réponse d'un compte quitté", async () => {
    const b = bridge();
    const pending: Record<string, (p: HistoryPage) => void> = {};
    b.getHistory.mockImplementation((puuid) => new Promise<HistoryPage>((r) => (pending[puuid] = r)));
    const { rerender } = wrap(b, "p-old");
    rerender(
      <BridgeContext.Provider value={b}>
        <FiltersProvider resetKey={0}>
          <Tiles puuid="p-new" />
        </FiltersProvider>
      </BridgeContext.Provider>,
    );
    pending["p-new"]!({ ...sampleHistory(0, "p-new"), hasMore: false });
    expect(await screen.findByRole("list")).toBeInTheDocument();
    pending["p-old"]!({ puuid: "p-old", start: 0, matches: [], hasMore: false, scores: [], average: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole("list")).toBeInTheDocument();
  });

  it("tuile score de performance avec notes ; absente avec un ancien serveur", async () => {
    const b = bridge();
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(withScores(sampleHistory(start, puuid))));
    wrap(b);
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    expect(within(list).getByText("Score de performance")).toBeInTheDocument();
    expect(within(list).getByText("Or par minute")).toBeInTheDocument();
    expect(within(list).getByText("Vision par minute")).toBeInTheDocument();
  });

  it("ancien serveur sans champ scores : aucune tuile score", async () => {
    const b = bridge();
    b.getHistory.mockImplementation((puuid, start) => {
      const { scores: _s, average: _a, ...old } = sampleHistory(start, puuid);
      return Promise.resolve(old as HistoryPage);
    });
    wrap(b);
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
    expect(within(list).queryByText("Score de performance")).not.toBeInTheDocument();
  });
});
