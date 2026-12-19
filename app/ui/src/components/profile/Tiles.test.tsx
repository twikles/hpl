import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleHistory, sampleMatch } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import { fakeBridge } from "../../testing";
import Tiles from "./Tiles";
import { average, buildTiles, gamesOf, perGame, type Game } from "./tiles-format";

const game = (over: Partial<Game> = {}): Game => ({
  kills: 5,
  deaths: 2,
  assists: 5,
  cs: 200,
  damage: 20000,
  durationS: 1200,
  teamKills: 20,
  teamDamage: 80000,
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

  it("moins de 3 parties : aucune tuile ; écart seulement s'il y a plus de 5 parties", () => {
    expect(buildTiles([game(), game()])).toEqual([]);
    expect(buildTiles([game(), game(), game()])[0]!.delta).toBeNull();
    const six = [game({ kills: 15 }), ...Array.from({ length: 5 }, () => game())];
    const kda = buildTiles(six).find((x) => x.id === "kda")!;
    expect(kda.delta).not.toBeNull();
    // Série de la plus ancienne à la plus récente : la meilleure partie est la dernière.
    expect(kda.series.at(-1)).toBeGreaterThan(kda.series[0]!);
  });
});

const wrap = (bridge: ReturnType<typeof fakeBridge>, puuid = ME_PUUID) =>
  render(
    <BridgeContext.Provider value={bridge}>
      <Tiles puuid={puuid} />
    </BridgeContext.Provider>,
  );
const bridge = () => fakeBridge(null);

describe("tuiles", () => {
  it("affiche cinq tuiles sur 28 parties (deux pages) avec valeurs en texte", async () => {
    const b = bridge();
    wrap(b);
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, null);
    expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 20, null);
    expect(within(list).getByText(/CS par minute, de la plus ancienne à la plus récente/)).toBeInTheDocument();
    expect(within(list).getAllByText(/sur tes 5 dernières/).length).toBeGreaterThan(0);
  });

  it("le filtre de file relance la requête avec la file choisie", async () => {
    const b = bridge();
    wrap(b);
    await screen.findByRole("list");
    await userEvent.click(screen.getByRole("button", { name: "ARAM" }));
    await waitFor(() => expect(b.getHistory).toHaveBeenCalledWith(ME_PUUID, 0, 450));
    expect(screen.getByRole("button", { name: "ARAM" })).toHaveAttribute("aria-pressed", "true");
  });

  it("file avec moins de 3 parties : message, filtre conservé", async () => {
    const b = bridge();
    b.getHistory.mockImplementation((puuid, _s, queue) =>
      Promise.resolve<HistoryPage>(
        queue === 450 ? { puuid, start: 0, matches: [sampleMatch(0)], hasMore: false } : sampleHistory(0, puuid),
      ),
    );
    wrap(b);
    await screen.findByRole("list");
    await userEvent.click(screen.getByRole("button", { name: "ARAM" }));
    expect(await screen.findByText(/Pas assez de parties dans cette file/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toutes" })).toBeInTheDocument();
  });

  it("section masquée sans filtre quand il y a moins de 3 parties", async () => {
    const b = bridge();
    b.getHistory.mockResolvedValue({ puuid: ME_PUUID, start: 0, matches: [sampleMatch(0)], hasMore: false });
    const { container } = wrap(b);
    await waitFor(() => expect(b.getHistory).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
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
        <Tiles puuid="p-new" />
      </BridgeContext.Provider>,
    );
    pending["p-new"]!({ ...sampleHistory(0, "p-new"), hasMore: false });
    expect(await screen.findByRole("list")).toBeInTheDocument();
    pending["p-old"]!({ puuid: "p-old", start: 0, matches: [], hasMore: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole("list")).toBeInTheDocument();
  });
});
