import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleMatch } from "../fixtures";
import Matches from "./Matches";

const DAY = 86_400_000;
const noonAgo = (days: number) => new Date(Date.now() - days * DAY).setHours(12, 0, 0, 0);
const at = (n: number, start: number) => ({ ...sampleMatch(n), gameCreation: start });
const show = (partial: boolean, matches = [at(0, noonAgo(1)), at(1, noonAgo(2)), at(2, noonAgo(2) - 7_200_000)]) =>
  render(<Matches matches={matches} partial={partial} puuid="puuid-me" scores={[]} lp={[]} catalog={null} onOpen={() => {}} />);
const heads = () => screen.getAllByRole("heading", { level: 2 }).slice(0, 2).map((h) => h.textContent);

describe("bilan du jour", () => {
  it("d'autres parties restent à charger : le dernier jour, peut-être incomplet, n'a pas de bilan", () => {
    show(true);
    expect(heads()[0]).toMatch(/1 V · 0 D/);
    expect(heads()[1]).not.toMatch(/\d V/);
  });

  it("tout est chargé : chaque jour a le sien", () => {
    show(false);
    expect(heads()[1]).toMatch(/1 V · 1 D/);
  });

  it("l'heure et le jour sont ceux de la fin de partie", () => {
    const late = { ...at(0, noonAgo(1)), durationS: 1800 };
    show(false, [late]);
    expect(document.querySelector("time")).toHaveTextContent("12:30");
  });
});
