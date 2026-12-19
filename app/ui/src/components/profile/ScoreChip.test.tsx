import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory, withScores } from "../../fixtures";
import type { HistoryPage } from "../../generated/HistoryPage";
import { fakeBridge } from "../../testing";
import MatchRow from "./MatchRow";
import RecentGames from "./RecentGames";
import { scoreOf } from "./score-format";

describe("note par partie", () => {
  it("scoreOf : note du joueur, null sinon ou sans notes", () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    expect(scoreOf(h.scores, h.matches[0]!.matchId, ME_PUUID)?.badge).toBe("mvp");
    expect(scoreOf(h.scores, "autre", ME_PUUID)).toBeNull();
    expect(scoreOf(undefined, h.matches[0]!.matchId, ME_PUUID)).toBeNull();
  });

  it("ligne d'historique : note /100 et MVP ; rien sans notes", () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    const m = h.matches[0]!;
    const { rerender } = render(
      <ul>
        <MatchRow match={m} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} scores={h.scores[0]!.players} />
      </ul>,
    );
    expect(screen.getByLabelText("Note 60 sur 100")).toBeInTheDocument();
    expect(screen.getByText("MVP")).toBeInTheDocument();
    rerender(
      <ul>
        <MatchRow match={m} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} />
      </ul>,
    );
    expect(screen.queryByText("MVP")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Note \d+ sur 100/)).not.toBeInTheDocument();
  });

  it("dernières parties de l'Accueil : note affichée, absente avec un ancien serveur", async () => {
    const b = fakeBridge(null);
    b.getHistory.mockResolvedValue(withScores(sampleHistory(0, ME_PUUID)));
    const { unmount } = render(
      <BridgeContext.Provider value={b}>
        <RecentGames puuid={ME_PUUID} catalog={sampleCatalog()} onNavigate={() => {}} />
      </BridgeContext.Provider>,
    );
    expect(await screen.findByLabelText("Note 60 sur 100")).toBeInTheDocument();
    unmount();
    const old = fakeBridge(null);
    const { scores: _s, average: _a, ...rest } = sampleHistory(0, ME_PUUID);
    old.getHistory.mockResolvedValue(rest as HistoryPage);
    render(
      <BridgeContext.Provider value={old}>
        <RecentGames puuid={ME_PUUID} catalog={sampleCatalog()} onNavigate={() => {}} />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("list", { name: "Dernières parties" });
    expect(screen.queryByLabelText(/Note \d+ sur 100/)).not.toBeInTheDocument();
  });
});
