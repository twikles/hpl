import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleMatch } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { RankAverages } from "../../generated/RankAverages";
import { fakeBridge, type FakeBridge } from "../../testing";
import Progress from "./Progress";

const averages: RankAverages = {
  championId: 103, role: "mid", patch: "26.24", fromPreviousPatch: false, bracket: "GOLD", bracketMax: "PLATINUM",
  games: 1234, lowData: false, durationS: 1800, kills: 6, deaths: 4.8, assists: 7, csPerMin: 7, goldPerMin: 400,
  damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 0.8,
};

/** Partie solo d'Ahri au milieu ; `n` croît avec le temps. */
function match(n: number, deaths = 8): MatchSummary {
  const base = sampleMatch(0, 1_000_000_000, "puuid-me");
  return {
    ...base, matchId: `EUW1_${n}`, queueId: 420, remake: false, durationS: 1800, gameCreation: n * 3_600_000,
    participants: base.participants.map((p) =>
      p.puuid === "puuid-me" ? { ...p, championId: 103, championName: "Ahri", role: "mid" as const, deaths: deaths + (n % 2), cs: 180 + (n % 3) * 10 } : p,
    ),
  };
}
const history = (n: number, deaths?: number) => Array.from({ length: n }, (_, i) => match(n - i, deaths));

const withAverages = (data: RankAverages = averages) => {
  const bridge = fakeBridge(null);
  bridge.getChampionAverages.mockResolvedValue(data);
  return bridge;
};

function show(bridge: FakeBridge, matches: MatchSummary[], tier: string | null = "GOLD") {
  const ui = (list: MatchSummary[]) => (
    <BridgeContext.Provider value={bridge}>
      <Progress matches={list} scores={[]} puuid="puuid-me" tier={tier} account="Lavande#EUW" catalog={sampleCatalog()} />
    </BridgeContext.Provider>
  );
  const view = render(ui(matches));
  return { ...view, update: (list: MatchSummary[]) => view.rerender(ui(list)) };
}
const card = () => screen.findByRole("region", { name: "Un point à travailler" });

beforeEach(() => localStorage.clear());

describe("Progresser", () => {
  it("un point, son chiffre, l'effectif des deux côtés et la confiance, plus d'autres choix", async () => {
    const bridge = withAverages();
    show(bridge, history(8));
    const region = await card();
    expect(bridge.getChampionAverages).toHaveBeenCalledWith(103, "mid", "GOLD", "PLATINUM");
    expect(region.textContent).toContain("8,5 par partie, contre 4,8 en moyenne");
    expect(region.textContent).toContain("8 dernières parties");
    expect(region.textContent).toMatch(/1\s234 parties/);
    expect(region.textContent).toContain("26.24");
    expect(region.textContent).toContain("Confiance : moyenne");
    const others = within(region).getByRole("list", { name: /Autres choix/ });
    expect(within(others).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
  });

  it("trop peu de parties : rien, et aucune demande au serveur", async () => {
    const bridge = withAverages();
    const { container } = show(bridge, history(4));
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(bridge.getChampionAverages).not.toHaveBeenCalled();
  });

  it("moyenne trop maigre, serveur muet ou joueur non classé : rien", async () => {
    for (const [bridge, tier] of [[withAverages({ ...averages, lowData: true }), "GOLD"], [fakeBridge(null), "GOLD"], [withAverages(), null]] as const) {
      const { container, unmount } = show(bridge, history(8), tier);
      await act(async () => {});
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("dernière partie hors classée solo : rien", async () => {
    const bridge = withAverages();
    const { container } = show(bridge, [{ ...match(9), queueId: 450 }, ...history(8)]);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("suivre un point, le retrouver sur les parties suivantes, puis arrêter", async () => {
    const bridge = withAverages();
    const view = show(bridge, history(8));
    await userEvent.click(within(await card()).getByRole("button", { name: "Suivre ce point : Morts" }));
    const follow = screen.getByRole("region", { name: "Point suivi" });
    expect(follow.textContent).toContain("Morts");
    expect(follow.textContent).toContain("Pas encore de nouvelle partie");
    view.update([match(10, 4), match(9, 6), ...history(8)]);
    const after = screen.getByRole("region", { name: "Point suivi" });
    expect(after.textContent).toContain("2 parties depuis");
    expect(after.textContent).toContain("5,5");
    expect(after.textContent).toContain("au départ 8,5");
    expect(after.textContent).toContain("moyenne du rang 4,8");
    await userEvent.click(within(after).getByRole("button", { name: "Arrêter le suivi" }));
    expect(await card()).toBeInTheDocument();
  });
});
