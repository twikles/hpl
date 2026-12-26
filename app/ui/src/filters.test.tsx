import { choose } from "./testing";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import FilterBar from "./components/filters/FilterBar";
import { FiltersProvider, QUEUE_IDS } from "./filters";

const view = (key: number) => (
  <FiltersProvider resetKey={key}>
    <FilterBar champions={[{ id: 103, name: "Ahri" }, { id: 222, name: "Jinx" }]} />
  </FiltersProvider>
);

describe("barre de filtres", () => {
  it("valeurs par défaut : toutes les files, tous les champions, tous les résultats", () => {
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveAttribute("data-value", "all");
    expect(screen.getByLabelText("Champion")).toHaveAttribute("data-value", "");
    expect(screen.getByLabelText("Résultat")).toHaveAttribute("data-value", "all");
  });

  it("changer de file réinitialise champion et résultat et mémorise la file", async () => {
    render(view(0));
    choose(screen.getByLabelText("Champion"), "Jinx");
    choose(screen.getByLabelText("Résultat"), "win");
    choose(screen.getByLabelText("File"), "solo");
    expect(screen.getByLabelText("Champion")).toHaveAttribute("data-value", "");
    expect(screen.getByLabelText("Résultat")).toHaveAttribute("data-value", "all");
    expect(localStorage.getItem("hpl.filters")).toBe("solo");
  });

  it("la file mémorisée est relue au démarrage", () => {
    localStorage.setItem("hpl.filters", "flex");
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveAttribute("data-value", "flex");
  });

  it.each(["n'importe quoi", "aram"])("valeur mémorisée inconnue ou retirée (%s) : défaut", (kept) => {
    localStorage.setItem("hpl.filters", kept);
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveAttribute("data-value", "all");
  });

  it("un changement de compte vide champion et résultat mais garde la file", async () => {
    const { rerender } = render(view(0));
    choose(screen.getByLabelText("File"), "flex");
    choose(screen.getByLabelText("Champion"), "Ahri");
    rerender(view(1));
    expect(screen.getByLabelText("Champion")).toHaveAttribute("data-value", "");
    expect(screen.getByLabelText("File")).toHaveAttribute("data-value", "flex");
  });

  it("Normale = 400 et 430", () => {
    expect(QUEUE_IDS.normal).toEqual([400, 430]);
  });
});
