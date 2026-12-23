import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { sampleCatalog, sampleHistory } from "../../fixtures";
import ScoreRows from "./ScoreRows";

describe("tableau des scores", () => {
  it("plusieurs bots au même puuid : une ligne chacun, sans clé en double", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const base = sampleHistory(0, "puuid-me").matches[0]!;
    const match = { ...base, participants: base.participants.map((p) => (p.puuid === "puuid-me" ? p : { ...p, puuid: "BOT" })) };
    render(<ScoreRows match={match} puuid="puuid-me" catalog={sampleCatalog()} onPlayer={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(match.participants.length);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
