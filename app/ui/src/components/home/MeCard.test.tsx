import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleProfile } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import { fakeBridge } from "../../testing";
import MeCard from "./MeCard";

const noop = () => {};
const id = (gameName: string) => ({ gameName, tagLine: "EUW" });

/** Historique dont la première partie du joueur est modifiée. */
function historyWith(over: Partial<HistoryPage["matches"][0]["participants"][0]>): HistoryPage {
  const h = sampleHistory(0, ME_PUUID);
  const me = h.matches[0]!.participants.find((p) => p.puuid === ME_PUUID)!;
  Object.assign(me, over);
  return h;
}

async function renderWith(history: HistoryPage) {
  const bridge = fakeBridge(null);
  bridge.getHistory.mockResolvedValue(history);
  render(<MeCard bridge={bridge} riotId={id("Lavande")} catalog={sampleCatalog()} onSettings={noop} onNavigate={noop} />);
  await screen.findByRole("list", { name: "Dernières parties" });
}

describe("faits marquants", () => {
  it("pentakill", async () => {
    await renderWith(historyWith({ pentaKills: 1 }));
    expect(within(screen.getByRole("list", { name: "Faits marquants" })).getByText(/Pentakill sur/)).toBeInTheDocument();
  });

  it("quadrakill", async () => {
    await renderWith(historyWith({ quadraKills: 1 }));
    expect(screen.getByText(/Quadrakill sur/)).toBeInTheDocument();
  });

  it("premier sang", async () => {
    await renderWith(historyWith({ firstBlood: true }));
    expect(screen.getByText(/Premier sang sur/)).toBeInTheDocument();
  });

  it("ancien corps de partie tout à zéro : aucune liste", async () => {
    await renderWith(historyWith({ pentaKills: 0, quadraKills: 0, firstBlood: false }));
    expect(screen.queryByRole("list", { name: "Faits marquants" })).toBeNull();
  });
});

describe("course entre comptes", () => {
  it("la réponse tardive de l'ancien compte est ignorée", async () => {
    const bridge = fakeBridge(null);
    const resolvers: Record<string, (p: PlayerProfile) => void> = {};
    bridge.getProfile.mockImplementation(
      (gameName: string) => new Promise<PlayerProfile>((r) => (resolvers[gameName] = r)),
    );
    const view = (riotId: { gameName: string; tagLine: string }) => (
      <MeCard bridge={bridge} riotId={riotId} catalog={null} onSettings={noop} onNavigate={noop} />
    );
    const { rerender } = render(view(id("Ancien")));
    rerender(view(id("Nouveau")));
    await act(async () => {
      resolvers["Nouveau"]!(sampleProfile({ gameName: "Nouveau", puuid: "p-new" }));
    });
    expect(await screen.findByText("Nouveau")).toBeInTheDocument();
    await act(async () => {
      resolvers["Ancien"]!(sampleProfile({ gameName: "Ancien", puuid: "p-old" }));
    });
    expect(screen.queryByText("Ancien")).toBeNull();
    expect(screen.getByText("Nouveau")).toBeInTheDocument();
  });
});
