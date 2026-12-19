import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import FilterBar from "./components/filters/FilterBar";
import { FiltersProvider, QUEUE_IDS } from "./filters";

const view = (key: number) => (
  <FiltersProvider resetKey={key}>
    <FilterBar champions={["Ahri", "Jinx"]} />
  </FiltersProvider>
);

describe("barre de filtres", () => {
  it("valeurs par défaut : toutes les files, tous les champions, tous les résultats", () => {
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveValue("all");
    expect(screen.getByLabelText("Champion")).toHaveValue("");
    expect(screen.getByLabelText("Résultat")).toHaveValue("all");
  });

  it("changer de file réinitialise champion et résultat et mémorise la file", async () => {
    render(view(0));
    await userEvent.selectOptions(screen.getByLabelText("Champion"), "Jinx");
    await userEvent.selectOptions(screen.getByLabelText("Résultat"), "win");
    await userEvent.selectOptions(screen.getByLabelText("File"), "solo");
    expect(screen.getByLabelText("Champion")).toHaveValue("");
    expect(screen.getByLabelText("Résultat")).toHaveValue("all");
    expect(localStorage.getItem("hpl.filters")).toBe("solo");
  });

  it("la file mémorisée est relue au démarrage", () => {
    localStorage.setItem("hpl.filters", "flex");
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveValue("flex");
  });

  it("valeur mémorisée inconnue : défaut", () => {
    localStorage.setItem("hpl.filters", "n'importe quoi");
    render(view(0));
    expect(screen.getByLabelText("File")).toHaveValue("all");
  });

  it("un changement de compte vide champion et résultat mais garde la file", async () => {
    const { rerender } = render(view(0));
    await userEvent.selectOptions(screen.getByLabelText("File"), "aram");
    await userEvent.selectOptions(screen.getByLabelText("Champion"), "Ahri");
    rerender(view(1));
    expect(screen.getByLabelText("Champion")).toHaveValue("");
    expect(screen.getByLabelText("File")).toHaveValue("aram");
  });

  it("Normale = 400 et 430", () => {
    expect(QUEUE_IDS.normal).toEqual([400, 430]);
  });
});
