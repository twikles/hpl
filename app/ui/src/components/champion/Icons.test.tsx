import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleCatalog } from "../../fixtures";
import { ItemIcon, Rune } from "./Icons";

const catalog = {
  ...sampleCatalog(),
  itemNames: { 6655: "Compagnon", 1056: "Anneau", 1052: "Tome" },
  itemFrom: { 6655: [1056, 1052, 1052] },
  runeNames: { 8112: "Électrocution" },
  runeTexts: { 8112: "Des dégâts en plus." },
};

describe("fiches d'objets et de runes", () => {
  it("la bulle d'un objet donne sa recette", () => {
    render(<ItemIcon id={6655} catalog={catalog} />);
    act(() => screen.getByRole("button", { name: "Compagnon" }).focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Recette : Anneau + Tome + Tome");
  });

  it("la bulle sort du panneau, qui sinon la couperait", () => {
    const { container } = render(<ItemIcon id={1056} catalog={catalog} />);
    act(() => screen.getByRole("button", { name: "Anneau" }).focus());
    expect(container).not.toContainElement(screen.getByRole("tooltip"));
  });

  it("un composant de base n'a pas de recette", () => {
    render(<ItemIcon id={1056} catalog={catalog} />);
    act(() => screen.getByRole("button", { name: "Anneau" }).focus());
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("Recette");
  });

  it("une rune dit ce qu'elle fait au survol, son nom accessible reste court", () => {
    render(<Rune id={8112} catalog={catalog} on={false} />);
    expect(screen.getByRole("img", { name: "Électrocution" })).toHaveAttribute("data-tip", "Électrocution\nDes dégâts en plus.");
  });
});
