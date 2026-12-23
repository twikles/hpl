import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MetPlayer } from "../../generated/MetPlayer";
import { fakeBridge, type FakeBridge } from "../../testing";
import MatchDetail from "./MatchDetail";

const match = (): MatchSummary => ({ ...sampleHistory(0, ME_PUUID).matches[0]!, remake: false });

function show(m: MatchSummary, prepare: (b: FakeBridge) => void) {
  const bridge = fakeBridge(null);
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <MatchDetail open={{ match: m, scores: undefined, puuid: ME_PUUID }} catalog={sampleCatalog()} rank={null} lp={null} onBack={vi.fn()} onPlayer={vi.fn()} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const met = (puuid: string, games: number, together: number): MetPlayer => ({ puuid, games, wins: games, together, togetherWins: together, lastAt: Number.MAX_SAFE_INTEGER });

describe("détail d'une partie : déjà croisé", () => {
  it("compte les autres parties, sans celle qu'on regarde", async () => {
    const m = match();
    const me = m.participants.find((p) => p.puuid === ME_PUUID)!;
    const ally = m.participants.find((p) => p.puuid !== ME_PUUID && p.teamId === me.teamId)!;
    const foe = m.participants.find((p) => p.teamId !== me.teamId)!;
    const once = m.participants.filter((p) => p.teamId !== me.teamId)[1]!;
    const bridge = show(m, (b) =>
      b.getMetPlayers.mockResolvedValue({
        players: [
          { ...met(ally.puuid, 4, 4), wins: me.win ? 3 : 2, togetherWins: me.win ? 3 : 2 },
          { ...met(foe.puuid, 2, 0), wins: me.win ? 1 : 0 },
          // Rien d'autre que cette partie : pas cité.
          met(once.puuid, 1, 0),
        ],
        truncated: false,
      }),
    );
    const box = await screen.findByRole("region", { name: "Déjà croisés" }, { timeout: 3000 });
    const rows = within(box).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(ally.gameName);
    expect(rows[0]).toHaveTextContent("3 autres parties · 3 dans la même équipe · 2 victoires");
    expect(rows[1]).toHaveTextContent("1 autre partie · 0 dans la même équipe · " + (me.win ? "0 victoire" : "0 victoire"));
    const asked = bridge.getMetPlayers.mock.calls[0]!;
    expect(asked[0]).toBe(ME_PUUID);
    expect(asked[1]).toHaveLength(9);
  });

  it("ne retire pas la partie affichée quand elle n'est visiblement pas comptée", async () => {
    const m = match();
    const me = m.participants.find((p) => p.puuid === ME_PUUID)!;
    const ally = m.participants.find((p) => p.puuid !== ME_PUUID && p.teamId === me.teamId)!;
    show(m, (b) => b.getMetPlayers.mockResolvedValue({ players: [{ ...met(ally.puuid, 2, 2), lastAt: m.gameCreation - 1 }], truncated: false }));
    const box = await screen.findByRole("region", { name: "Déjà croisés" }, { timeout: 3000 });
    expect(box).toHaveTextContent("2 autres parties · 2 dans la même équipe");
  });

  it("ne demande rien pour un joueur sans nom, et se tait sans résultat ou sur un ancien serveur", async () => {
    const m = match();
    const hidden = m.participants.find((p) => p.puuid !== ME_PUUID)!;
    hidden.gameName = "";
    const bridge = show(m, (b) => b.getMetPlayers.mockRejectedValue("not_found"));
    await vi.waitFor(() => expect(bridge.getMetPlayers).toHaveBeenCalled(), { timeout: 3000 });
    expect(bridge.getMetPlayers.mock.calls[0]![1]).not.toContain(hidden.puuid);
    expect(screen.queryByRole("region", { name: "Déjà croisés" })).not.toBeInTheDocument();
  });
});

describe("détail d'une partie : or et expérience", () => {
  const minutes = (perMinute: number) => Array.from({ length: 21 }, (_, i) => i * perMinute);
  const advanced = async (timeline: ReturnType<typeof sampleTimeline>) => {
    const m = match();
    const blue = m.participants.find((p) => p.puuid === ME_PUUID)!.teamId;
    show(m, (b) =>
      b.getMatchTimeline.mockResolvedValue({
        ...timeline,
        gold: timeline.gold ?? m.participants.map((p) => minutes(p.teamId === blue ? 420 : 400)),
        xp: timeline.xp ?? m.participants.map((p) => minutes(p.teamId === blue ? 300 : 340)),
      }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Avancé" }));
  };

  it("deux courbes d'écart entre les équipes, avec 10 et 15 min écrits", async () => {
    await advanced(sampleTimeline());
    const gold = await screen.findByRole("img", { name: /Écart d'or/ });
    expect(gold).toHaveAccessibleName(/10 min : \+1\s?000/);
    const box = screen.getByRole("region", { name: "Or et expérience" });
    expect(box).toHaveTextContent(/À 15 min\s*\+1\s?500/);
    expect(box).toHaveTextContent(/Fin\s*−4\s?000/);
    expect(screen.getByRole("img", { name: /Écart d'expérience/ })).toBeInTheDocument();
  });

  it("chronologie sans or (gardée avant) : le dit", async () => {
    await advanced({ ...sampleTimeline(), gold: [], xp: [] });
    expect(await screen.findByText("Pas de courbe pour cette partie.")).toBeInTheDocument();
  });
});
