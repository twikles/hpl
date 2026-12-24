import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleAverages, sampleCatalog, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import { fakeBridge, type FakeBridge } from "../../testing";
import MatchDetail from "./MatchDetail";

const sample = (): MatchSummary => ({ ...sampleHistory(0, ME_PUUID).matches[0]!, queueId: 420 });
const minutes = () => Array.from({ length: 10 }, (_, i) => Array.from({ length: 31 }, (_, m) => m * (i < 5 ? 420 : 380)));

function show(match = sample(), prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(null);
  bridge.getMatchTimeline.mockResolvedValue({ ...sampleTimeline(), gold: minutes(), xp: minutes() });
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <MatchDetail open={{ match, puuid: ME_PUUID }} catalog={sampleCatalog()} rank={null} lp={null} onPlayer={vi.fn()} />
    </BridgeContext.Provider>,
  );
  return { bridge, match };
}
const open = () => userEvent.click(screen.getByRole("tab", { name: "Duel" }));

describe("onglet Duel", () => {
  it("montre le verdict, les écarts à la fin puis à 10 min, et la courbe d'or", async () => {
    const { bridge } = show();
    expect(bridge.getMatchTimeline).not.toHaveBeenCalled();
    await open();
    expect(await screen.findByRole("img", { name: /^Écart d'or/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
    const gaps = screen.getByRole("list", { name: "Écarts contre le vis-à-vis" });
    const line = (name: string) => within(gaps).getByText(name).closest("li")!;
    await userEvent.click(screen.getByRole("button", { name: "À 10 min" }));
    expect(line("Or").textContent).toContain("+400");
    // Les CS à 10 min ne sont pas dans cette chronologie, la vision n'a que la fin.
    expect(line("CS").textContent).toContain("inconnu");
    expect(line("Vision").textContent).toContain("inconnu");
    await userEvent.click(screen.getByRole("tab", { name: "Avancé" }));
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
  });

  it("change de rôle sans rien redemander", async () => {
    const { bridge } = show();
    await open();
    const roles = await screen.findByRole("group", { name: "Voie" });
    await userEvent.click(within(roles).getByRole("button", { name: "Top" }));
    expect(within(roles).getByRole("button", { name: "Top" })).toHaveAttribute("aria-pressed", "true");
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
  });

  it("dit en phrases ce qui a marché et ce qui reste à travailler, chiffres au survol", async () => {
    const match = sample();
    const me = match.participants.find((p) => p.puuid === ME_PUUID)!;
    me.deaths = 30;
    const { bridge } = show(match, (b) =>
      b.getChampionAverages.mockResolvedValue(sampleAverages({ championId: me.championId, role: me.role!, deaths: 5 })),
    );
    await open();
    const weak = await screen.findByRole("region", { name: "À travailler" });
    const said = within(weak).getByText("Tu es mort trop souvent.");
    await waitFor(() => expect(said.dataset.tip).toContain("moyenne"));
    expect(said.dataset.tip).toContain("30");
    expect(said.dataset.tip).toContain("vis-à-vis");
    expect(bridge.getChampionAverages).toHaveBeenCalledWith(me.championId, me.role, null, null);
  });

  it("n'a pas d'onglet en ARAM", () => {
    show({ ...sample(), queueId: 450 });
    expect(screen.queryByRole("tab", { name: "Duel" })).not.toBeInTheDocument();
  });
});
