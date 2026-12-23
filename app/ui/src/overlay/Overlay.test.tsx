import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { OverlayView } from "./Overlay";

const item = (id: number, name: string, owned = false) => ({ id, name, owned, icon: "", gold: 1100 });

test("montre seulement les objets, avec ceux déjà achetés", () => {
  render(
    <OverlayView
      state={{
        championName: "Caitlyn",
        missingGold: 450,
        skills: { maxOrder: ["Q", "W", "E"], next: "W", ready: true },
        matchups: [{ role: "adc", allyName: "Caitlyn", allyIcon: "", enemyName: "Ashe", enemyIcon: "", diff: -600, mine: true }],
        start: [],
        build: [item(1, "Bottes", true)],
        counters: [{ item: item(2, "Anti-soin"), reason: "1 soigneur en face" }],
      }}
    />,
  );
  expect(screen.queryByText("Caitlyn")).toBeNull();
  expect(screen.getByText("Anti-soin")).toBeTruthy();
  expect(screen.queryByText("Prochain")).toBeNull();
  expect(screen.getByText("-600")).toBeTruthy();
  expect(screen.getByText("Q › W › E")).toBeTruthy();
  expect(screen.getByText("Bottes, acheté")).toBeTruthy();
  expect(screen.queryByText("1 soigneur en face")).toBeNull();
});
