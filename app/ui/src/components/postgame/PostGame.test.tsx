import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { fakeBridge } from "../../testing";
import PostGame from "./PostGame";

const matches = () => sampleHistory(0, ME_PUUID).matches;
const events = (): MatchTimeline => {
  const match = matches()[0]!;
  const me = match.participants.findIndex((p) => p.puuid === ME_PUUID);
  const foe = (me + 5) % 10;
  return {
    ...sampleTimeline(),
    gold: Array.from({ length: 10 }, (_, i) => Array.from({ length: 31 }, (_, m) => m * (i < 5 ? 420 : 390))),
    events: {
      kills: [
        { atMs: 370_000, killer: foe, victim: me, assists: [], x: 5000, y: 10000 },
        { atMs: 700_000, killer: me, victim: foe, assists: [], x: 7400, y: 7400 },
      ],
      objectives: [],
      wards: Array.from({ length: 10 }, () => []),
      positions: [],
    },
  };
};

function show(data: MatchTimeline | null = events()) {
  const bridge = fakeBridge(null);
  if (data) bridge.getMatchTimeline.mockResolvedValue(data);
  else bridge.getMatchTimeline.mockRejectedValue("unreachable");
  const history = matches();
  render(
    <BridgeContext.Provider value={bridge}>
      <PostGame open={{ match: history[0]!, puuid: ME_PUUID }} history={history} catalog={sampleCatalog()} tier={null} lp={18} onPlayer={vi.fn()} />
    </BridgeContext.Provider>,
  );
  return { bridge };
}

describe("écran d'après-partie", () => {
  it("bannière, scores, fil de la partie, mission puis moyenne, dans cet ordre", async () => {
    show();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Victoire|Défaite/);
    await screen.findByRole("group", { name: "Moments de la partie" });
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(["Tableau des scores", "Le fil de la partie", "Ta prochaine mission", "Contre ta moyenne"]);
    expect(screen.getAllByRole("listitem").filter((li) => li.classList.contains("pg-row"))).toHaveLength(10);
  });

  it("chaque moment se choisit au clavier et dit ce qui s'est passé et quoi faire", async () => {
    const { bridge } = show();
    const list = await screen.findByRole("group", { name: "Moments de la partie" });
    const [first, second] = within(list).getAllByRole("button");
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Pose une balise avant d'avancer.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Carte/ })).toBeInTheDocument();
    second!.focus();
    await userEvent.keyboard("{Enter}");
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(second!.textContent).toContain("Duel gagné");
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
  });

  it("le duel et les détails s'ouvrent à la demande, sur l'onglet Duel", async () => {
    const { bridge } = show();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Duel et détails" }));
    expect(screen.getByRole("tab", { name: "Duel" })).toHaveAttribute("aria-selected", "true");
    expect(bridge.getMatchTimeline).toHaveBeenCalledTimes(1);
  });

  it("chronologie sans événements : le dit sans inventer de moment", async () => {
    show({ ...sampleTimeline(), gold: events().gold });
    expect(await screen.findByText("Pas de moments pour cette partie.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Moments de la partie" })).not.toBeInTheDocument();
  });

  it("chronologie injoignable : le reste de l'écran reste", async () => {
    show(null);
    expect(await screen.findByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Ta prochaine mission" })).toBeInTheDocument();
  });
});
