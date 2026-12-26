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

  it("un ensemble se compare à la moyenne des parties au même nombre d'objets, pas à 50 %", () => {
    const itemTriples = [row([1, 2, 3], 300, 0.532), row([1, 2, 4], 300, 0.56)];
    const details = { games: 1000, itemPairs: [], itemTriples, itemSlots: [[], [], []], slotGames: [900, 900, 900] };
    const { rerender } = render(<Objects details={sampleDetails({ ...details, slotWinRates: [0.5, 0.52, 0.547] })} catalog={null} />);
    expect(screen.getByText(/53,2/)).toHaveClass("down");
    expect(screen.getByText(/56,0/)).toHaveClass("up");
    // Un ancien serveur ne donne pas la moyenne : pas de couleur.
    rerender(<Objects details={sampleDetails(details)} catalog={null} />);
    expect(screen.getByText(/53,2/)).not.toHaveClass("down");
    expect(screen.getByText(/53,2/)).not.toHaveClass("up");
  });
});
