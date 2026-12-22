import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleCatalog, sampleHistory, withScores } from "../../fixtures";
import MatchRow from "./MatchRow";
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
    expect(screen.getByText("Note 60 sur 100")).toBeInTheDocument();
    expect(screen.getByText("MVP")).toBeInTheDocument();
    rerender(
      <ul>
        <MatchRow match={m} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} />
      </ul>,
    );
    expect(screen.queryByText("MVP")).not.toBeInTheDocument();
    expect(screen.queryByText(/Note \d+ sur 100/)).not.toBeInTheDocument();
  });

  it("ACE : libellé du badge de l'équipe perdante", () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    const players = h.scores[0]!.players.map((p) => (p.puuid === ME_PUUID ? { ...p, badge: "ace" as const } : p));
    render(
      <ul>
        <MatchRow match={h.matches[0]!} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} scores={players} />
      </ul>,
    );
    expect(screen.getByText("ACE")).toBeInTheDocument();
    expect(screen.queryByText("MVP")).not.toBeInTheDocument();
  });

  it("détail de la partie : colonne « Note » pour chaque joueur", async () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    render(
      <ul>
        <MatchRow match={h.matches[0]!} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} scores={h.scores[0]!.players} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getAllByRole("columnheader", { name: "Note", hidden: true })).toHaveLength(2);
    expect(screen.getAllByText(/^Note \d+ sur 100$/)).toHaveLength(1 + 10);
  });
});
