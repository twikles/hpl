import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleCatalog, sampleHistory, withScores } from "../../fixtures";
import { MatchLine } from "../../scene/Matches";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { scoreOf } from "./score-format";

const line = (match: MatchSummary, scores: MatchScores[]) => (
  <li>
    <MatchLine match={match} me={match.participants.find((p) => p.puuid === ME_PUUID)!} scores={scores} lp={[]} catalog={sampleCatalog()} when="" onOpen={() => {}} />
  </li>
);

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
        {line(m, h.scores)}
      </ul>,
    );
    expect(screen.getByText("Note 60 sur 100")).toBeInTheDocument();
    expect(screen.getByText("MVP")).toBeInTheDocument();
    rerender(
      <ul>
        {line(m, [])}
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
        {line(h.matches[0]!, [{ ...h.scores[0]!, players }])}
      </ul>,
    );
    expect(screen.getByText("ACE")).toBeInTheDocument();
    expect(screen.queryByText("MVP")).not.toBeInTheDocument();
  });

});
