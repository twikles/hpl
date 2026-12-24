import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleMatchRanks, sampleTimeline } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import { fakeBridge, type FakeBridge } from "../../testing";
import MatchDetail from "./MatchDetail";

const sample = (): MatchSummary => ({ ...sampleHistory(0, ME_PUUID).matches[0]!, queueId: 420 });

function show(match: MatchSummary = sample(), prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(null);
  prepare(bridge);
  const view = render(
    <BridgeContext.Provider value={bridge}>
      <MatchDetail open={{ match, puuid: ME_PUUID }} catalog={sampleCatalog()} rank={null} lp={null} onPlayer={vi.fn()} />
    </BridgeContext.Provider>,
  );
  return { ...view, bridge, match };
}

const tab = (name: string) => userEvent.click(screen.getByRole("tab", { name }));
const grid = () => screen.findByRole("grid", { name: "Matrice des éliminations" });
/** Les cellules chiffrées d'une ligne, total compris. */
const cells = (row: Element) => [...row.querySelectorAll("td")].map((c) => c.textContent);
const sum = (list: number[]) => list.reduce((n, v) => n + v, 0);
const shown = (v: string | null) => Number(v) || 0;

describe("détail d'une partie : appels à la demande", () => {
  it("ne demande la chronologie qu'à l'ouverture d'un onglet qui la montre, une seule fois", async () => {
    const { bridge, match } = show();
    await waitFor(() => expect(bridge.getMatchRanks).toHaveBeenCalled());
    await tab("Détails");
    expect(bridge.getMatchTimeline).not.toHaveBeenCalled();
    await tab("Avancé");
    await grid();
    await tab("Équipement");
    await tab("Tableau des scores");
    await tab("Avancé");
    await grid();
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
    expect(bridge.getMatchTimeline).toHaveBeenCalledWith(match.matchId);
    expect(bridge.getMatchRanks).toHaveBeenCalledTimes(1);
  });

  it("une partie refermée aussitôt ouverte ne coûte aucun appel de rang", () => {
    vi.useFakeTimers();
    try {
      const { bridge, unmount } = show();
      act(() => vi.advanceTimersByTime(100));
      unmount();
      act(() => vi.advanceTimersByTime(5000));
      expect(bridge.getMatchRanks).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("onglet Avancé : matrice des éliminations", () => {
  // Résumé dans le désordre : la chronologie suit cet ordre, l'écran range par équipe.
  const reversed = () => {
    const m = sample();
    return { ...m, participants: [...m.participants].reverse() };
  };

  it("totaux par ligne et par colonne, exécutions à part", async () => {
    const timeline = sampleTimeline();
    const { match } = show(reversed());
    await tab("Avancé");
    const table = await grid();
    const order = [...match.participants.keys()].sort((a, b) => match.participants[a]!.teamId - match.participants[b]!.teamId);
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(10);
    rows.forEach((row, r) => {
      const values = cells(row);
      expect(values).toHaveLength(11);
      expect(values.slice(0, 10).map(shown)).toEqual(order.map((j) => timeline.kills[order[r]!]![j]!));
      expect(shown(values[10]!)).toBe(sum(timeline.kills[order[r]!]!));
    });
    const [total, executions] = [...table.querySelectorAll("tfoot tr")];
    const columns = order.map((j) => sum(timeline.kills.map((line) => line[j]!)));
    expect(cells(total!).map(shown)).toEqual([...columns, sum(columns)]);
    expect(cells(executions!).map(shown)).toEqual([...order.map((j) => timeline.executions[j]!), sum(timeline.executions)]);
  });

  it("au clavier : une seule case tabulable, les flèches la déplacent, la phrase suit", async () => {
    const { match } = show();
    await tab("Avancé");
    const table = await grid();
    const all = within(table).getAllByRole("gridcell");
    expect(all).toHaveLength(100);
    expect(all.filter((c) => c.tabIndex === 0)).toHaveLength(1);
    const name = (i: number) => match.participants[i]!.gameName;
    act(() => all[0]!.focus());
    await userEvent.keyboard("{ArrowDown}{ArrowRight}{End}");
    const cell = all[19]!;
    expect(cell).toHaveFocus();
    expect(cell.tabIndex).toBe(0);
    expect(all[0]!.tabIndex).toBe(-1);
    expect(cell.getAttribute("aria-label")).toContain(name(1));
    expect(cell.getAttribute("aria-label")).toContain(name(9));
    expect(document.querySelector(".gd-kills-read")).toHaveTextContent(cell.getAttribute("aria-label")!);
    await userEvent.keyboard("{Home}{ArrowUp}{ArrowUp}");
    expect(all[0]).toHaveFocus();
  });

  it("la diagonale parle d'un seul joueur, les alliés de leur équipe", async () => {
    const { match } = show();
    await tab("Avancé");
    const all = within(await grid()).getAllByRole("gridcell");
    expect(all[0]!.getAttribute("aria-label")).toBe(`${match.participants[0]!.gameName} : pas d'élimination sur soi-même.`);
    expect(all[1]!.getAttribute("aria-label")).toContain("même équipe");
  });

  it("au survol : la ligne, la colonne et la phrase", async () => {
    show();
    await tab("Avancé");
    const table = await grid();
    const cell = within(table).getAllByRole("gridcell")[27]!;
    fireEvent.mouseEnter(cell);
    expect(cell).toHaveClass("at");
    expect(table.querySelectorAll("td.cross").length).toBeGreaterThan(9);
    expect(document.querySelector(".gd-kills-read")).toHaveTextContent(cell.getAttribute("aria-label")!);
  });

  it("chargement annoncé", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockReturnValue(new Promise(() => {})));
    await tab("Avancé");
    expect(screen.getByRole("status")).toHaveTextContent("Chargement de la chronologie");
  });

  it("indisponible : le dit, sans Réessayer", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockRejectedValue("not_found"));
    await tab("Avancé");
    expect(await screen.findByText("Chronologie indisponible pour cette partie.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("serveur injoignable : message et Réessayer, qui redemande", async () => {
    const { bridge } = show(sample(), (b) => b.getMatchTimeline.mockRejectedValueOnce("unreachable"));
    await tab("Avancé");
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await grid();
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(2);
  });

  it("chronologie qui ne couvre pas tous les joueurs : indisponible plutôt que des zéros", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockResolvedValue({ kills: [], executions: [], items: [] }));
    await tab("Avancé");
    expect(await screen.findByText("Chronologie indisponible pour cette partie.")).toBeInTheDocument();
  });
});

describe("Équipement : achats minutés", () => {
  const timeline = () => ({
    ...sampleTimeline(),
    items: Array.from({ length: 10 }, (_, i) =>
      i === 2
        ? [
            { atMs: 15_000, itemId: 6655, sold: false },
            { atMs: 50_000, itemId: 3020, sold: false },
            { atMs: 615_000, itemId: 6655, sold: true },
          ]
        : [],
    ),
  });

  it("groupés par minute ; une vente se lit sans la couleur", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockResolvedValue(timeline()));
    await tab("Équipement");
    const list = await screen.findByRole("list", { name: "Achats minute par minute" });
    const groups = [...list.children] as HTMLElement[];
    expect(groups.map((g) => g.querySelector(".gd-buy-min")!.textContent)).toEqual(["0 min", "10 min"]);
    expect(within(groups[0]!).getAllByRole("listitem")).toHaveLength(2);
    expect(groups[0]).not.toHaveTextContent("Vendu");
    expect(groups[1]).toHaveTextContent("Vendu");
    expect(groups[1]).toHaveTextContent("Compagnon de Luden");
  });

  it("suit le joueur choisi ; aucun achat : le dit", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockResolvedValue(timeline()));
    await tab("Équipement");
    await screen.findByRole("list", { name: "Achats minute par minute" });
    await userEvent.click(within(screen.getByRole("group", { name: "Joueur affiché" })).getAllByRole("button")[0]!);
    expect(screen.getByText("Aucun achat enregistré.")).toBeInTheDocument();
  });

  it("chronologie indisponible : le reste de l'équipement reste là", async () => {
    show(sample(), (b) => b.getMatchTimeline.mockRejectedValue("not_found"));
    await tab("Équipement");
    expect(await screen.findByText("Chronologie indisponible pour cette partie.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Objets en fin de partie" })).toBeInTheDocument();
  });
});

describe("tableau des scores : rang actuel des joueurs", () => {
  const slots = () => [...document.querySelectorAll<HTMLElement>(".gd-rk")];
  const loaded = () => waitFor(() => expect(document.querySelectorAll(".gd-rk img, .gd-rk svg").length).toBeGreaterThan(0), { timeout: 3000 });

  it("garde dix places avant la réponse, puis y pose emblèmes, « Non classé » et rien pour le non lu", async () => {
    show();
    expect(slots()).toHaveLength(10);
    expect(slots().every((s) => s.textContent === "")).toBe(true);
    await loaded();
    expect(screen.getByLabelText(/Rang actuel en solo\/duo, pas celui du jour de la partie/)).toBeInTheDocument();
    const [first] = slots();
    expect(first).toHaveTextContent("Or II");
    expect(first!.getAttribute("data-tip")).toBe("Rang actuel : Or II, 10 LP");
    expect(slots()[7]).toHaveTextContent("Non classé");
    expect(slots()[9]!.textContent).toBe("");
    expect(slots()).toHaveLength(10);
  });

  it("classée en flex : le rang flex", async () => {
    show({ ...sample(), queueId: 440 });
    await loaded();
    expect(screen.getByLabelText(/Rang actuel en flex/)).toBeInTheDocument();
    expect(slots()[0]).toHaveTextContent("Non classé");
  });

  it("rangs partiels : le dit, Réessayer redemande sans vider ce qui est lu", async () => {
    const { bridge } = show();
    await loaded();
    expect(screen.getByText("Certains rangs n'ont pas pu être lus.")).toBeInTheDocument();
    bridge.getMatchRanks.mockReturnValue(new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(bridge.getMatchRanks).toHaveBeenCalledTimes(2));
    expect(slots()[0]).toHaveTextContent("Or II");
  });

  it("échec : aucun rang inventé", async () => {
    show(sample(), (b) => b.getMatchRanks.mockRejectedValue("unreachable"));
    expect(await screen.findByText("Rangs actuels indisponibles.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText("Non classé")).not.toBeInTheDocument();
    expect(slots().every((s) => s.textContent === "")).toBe(true);
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
  });

  it("plus de dix joueurs : dit que dix rangs sont lus, sans Réessayer inutile", async () => {
    const m = sample();
    const sixteen = [...m.participants, ...m.participants.slice(0, 6).map((p) => ({ ...p, puuid: `${p.puuid}-bis` }))];
    show({ ...m, participants: sixteen }, (b) =>
      b.getMatchRanks.mockResolvedValue({
        currentRank: sixteen.map((_, i) => (i < 10 ? sampleMatchRanks().currentRank[0]! : null)),
        partial: true,
      }),
    );
    expect(await screen.findByText("Dix rangs au plus sont lus par partie.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  });
});
