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
});
