import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleDetails } from "../../fixtures";
import { Choices, Objects } from "./Tables";

const row = <T,>(value: T, games: number, winRate = 0.5) => ({ value, games, winRate });

describe("parts et couleurs des tableaux de la fiche", () => {
  it("ordre des compétences : part parmi les parties dont l'ordre est connu", () => {
    const details = sampleDetails({ games: 4772, skillOrders: [row(["Q", "E", "W"] as ["Q", "E", "W"], 797), row(["E", "Q", "W"] as ["E", "Q", "W"], 4)] });
    render(<Choices details={details} catalog={null} kit={[]} />);
    const box = screen.getByRole("region", { name: "Compétences" });
    expect(box).toHaveTextContent(/99,5\s%/);
    expect(within(box).getAllByRole("list")[0]!.children).toHaveLength(1);
  });

  it("4e objet et ensembles de 4 : part parmi les parties arrivées à ce rang", () => {
    const details = sampleDetails({
      games: 4772,
      itemPairs: [],
      itemTriples: [],
      itemQuads: [row([1, 2, 3, 4], 50)],
      itemSlots: [[], [], [], [row(6333, 123)]],
      slotGames: [4700, 4000, 2500, 427, 0, 0],
    });
    render(<Objects details={details} catalog={null} />);
    expect(screen.getByRole("list", { name: "Objet 4" })).toHaveTextContent(/28,8\s%/);
    // 50 sur 427 : le seuil de 2 % de toutes les parties le cachait.
    expect(screen.getByRole("group", { name: "Ensembles d'objets" }).parentElement).toHaveTextContent(/11,7\s%/);
  });
});
