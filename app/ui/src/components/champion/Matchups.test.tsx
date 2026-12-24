import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MatchupsResponse } from "../../generated/MatchupsResponse";
import Matchups, { edge, stepNote, verdict } from "./Matchups";

describe("verdict d'un duel", () => {
  it.each([
    [0.52, "favorable"],
    [0.519, "even"],
    [0.48, "unfavorable"],
    [0.481, "even"],
  ])("%s : %s", (rate, expected) => {
    expect(verdict(rate, 50)).toBe(expected);
  });

  it("ne dit rien sous 50 parties", () => {
    expect(verdict(0.6, 49)).toBeNull();
  });

  it("écrit la pastille sur la carte et dit d'après quoi elle est calculée", () => {
    const row = (opponentId: number, games: number, winRate: number) => ({ opponentId, games, winRate });
    const duels = {
      championId: 103,
      role: "mid",
      games: 900,
      matchups: [row(1, 310, 0.56), row(2, 49, 0.4), row(3, 80, 0.5)],
      best: [row(1, 310, 0.56), row(3, 80, 0.5)],
      worst: [row(2, 49, 0.4)],
    } as unknown as MatchupsResponse;
    render(<Matchups name="Ahri" duels={duels} synergies={null} catalog={null} onChampion={() => {}} />);
    const good = within(screen.getByRole("list", { name: "Bon contre" })).getAllByRole("listitem");
    expect(good[0]).toHaveTextContent("Favorable");
    expect(good[1]).toHaveTextContent("Équilibré");
    const bad = screen.getByRole("list", { name: "Mauvais contre" });
    expect(bad).not.toHaveTextContent(/favorable|équilibré/i);
    expect(screen.getByText("Verdict d'après le taux de victoire : favorable à partir de 52 %, défavorable à 48 % ou moins, à partir de 50 parties.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("voie gagnée");
  });
});

describe("duel élargi", () => {
  it("n'est signalé que s'il sort de ce que les filtres affichent", () => {
    expect(stepNote(undefined, false)).toBeNull();
    expect(stepNote("tier", false)).toBeNull();
    expect(stepNote("allRanks", false)).toBe("tous rangs");
    // « Tous rangs » est déjà le choix : la première étape n'élargit rien.
    expect(stepNote("allRanks", true)).toBeNull();
    expect(stepNote("twoPatches", true)).toBe("tous rangs, 2 patchs");
  });

  it("porte son étape sur la carte", () => {
    const rows = [{ opponentId: 1, games: 60, winRate: 0.56, step: "allRanks" }];
    const duels = { championId: 103, role: "mid", bracket: "GOLD", bracketMax: null, games: 9, matchups: rows, best: rows, worst: [] } as unknown as MatchupsResponse;
    render(<Matchups name="Ahri" duels={duels} synergies={null} catalog={null} onChampion={() => {}} />);
    expect(within(screen.getByRole("list", { name: "Bon contre" })).getByRole("listitem")).toHaveTextContent("tous rangs");
  });
});

describe("écart et rangement des duels", () => {
  it("écrit l'écart en points, pas en pourcentage", () => {
    expect(edge(0.57)).toBe("+7,0 pt");
    expect(edge(0.5)).toBe("0,0 pt");
    expect(edge(0.46)).toMatch(/^.4,0 pt$/);
  });

  it("ne range pas un duel équilibré sous « Mauvais contre »", () => {
    const row = (opponentId: number, games: number, winRate: number) => ({ opponentId, games, winRate });
    const rows = [row(1, 200, 0.49), row(2, 200, 0.45), row(3, 30, 0.49)];
    const duels = { championId: 103, role: "mid", games: 900, matchups: rows, best: [], worst: rows } as unknown as MatchupsResponse;
    render(<Matchups name="Ahri" duels={duels} synergies={null} catalog={null} onChampion={() => {}} />);
    const bad = screen.getByRole("list", { name: "Mauvais contre" });
    expect(within(bad).getAllByRole("listitem")).toHaveLength(2);
    expect(bad).not.toHaveTextContent("Équilibré");
  });
});
