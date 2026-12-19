import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import { fakeBridge } from "../../testing";
import RecentGames from "./RecentGames";

function historyWith(over: Partial<HistoryPage["matches"][0]["participants"][0]>): HistoryPage {
  const h = sampleHistory(0, ME_PUUID);
  Object.assign(h.matches[0]!.participants.find((p) => p.puuid === ME_PUUID)!, over);
  return h;
}

function view(bridge: ReturnType<typeof fakeBridge>, puuid = ME_PUUID, onNavigate = () => {}) {
  return (
    <BridgeContext.Provider value={bridge}>
      <RecentGames puuid={puuid} catalog={sampleCatalog()} onNavigate={onNavigate} />
    </BridgeContext.Provider>
  );
}

async function renderWith(history: HistoryPage) {
  const bridge = fakeBridge(null);
  bridge.getHistory.mockResolvedValue(history);
  render(view(bridge));
  await screen.findByRole("list", { name: "Dernières parties" });
}

describe("faits marquants", () => {
  it("pentakill", async () => {
    await renderWith(historyWith({ pentaKills: 1 }));
    expect(screen.getByRole("list", { name: "Faits marquants" })).toHaveTextContent(/Pentakill sur/);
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

describe("dernières parties", () => {
  it("ouvre l'Historique au clic", async () => {
    const bridge = fakeBridge(null);
    const onNavigate = vi.fn();
    render(view(bridge, ME_PUUID, onNavigate));
    await userEvent.click((await screen.findAllByRole("button"))[0]!);
    expect(onNavigate).toHaveBeenCalledWith("history");
  });

  it("une réponse tardive de l'ancien joueur est ignorée", async () => {
    const bridge = fakeBridge(null);
    const pending: Record<string, (h: HistoryPage) => void> = {};
    bridge.getHistory.mockImplementation((puuid: string) => new Promise<HistoryPage>((r) => (pending[puuid] = r)));
    const { rerender } = render(view(bridge, "p-old"));
    rerender(view(bridge, "p-new"));
    await act(async () => pending["p-new"]!(sampleHistory(0, "p-new")));
    await act(async () => pending["p-old"]!(historyWith({})));
    expect(await screen.findByRole("list", { name: "Dernières parties" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(3);
    // Les boutons montrent les parties du nouveau joueur (aucune du joueur « me »).
    expect(bridge.getHistory).toHaveBeenCalledWith("p-new", 0, null);
  });
});
