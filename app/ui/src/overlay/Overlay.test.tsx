import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { OverlayPanel, SkillMarker } from "./Overlay";

const item = (id: number, name: string, owned = false) => ({ id, name, owned, icon: "", gold: 1100 });

const state = {
  championName: "Caitlyn",
  start: [],
  build: [item(1, "Bottes", true)],
  counters: [{ item: item(2, "Anti-soin"), reason: "1 soigneur en face" }],
  missingGold: 450,
  matchups: [{ role: "adc" as const, allyName: "Caitlyn", allyIcon: "", enemyName: "Ashe", enemyIcon: "", diff: -1200, mine: true }],
  skills: { maxOrder: ["Q" as const, "W" as const, "E" as const] as ["Q", "W", "E"], next: "W" as const, ready: true },
};

test("le panneau montre les objets, l'or manquant et les écarts, sans texte en trop", () => {
  render(<OverlayPanel state={state} />);
  expect(screen.getByText("Bottes, acheté")).toBeTruthy();
  expect(screen.getByText("Anti-soin")).toBeTruthy();
  expect(screen.getByText("manque 450")).toBeTruthy();
  expect(screen.getByText("-1,2k")).toBeTruthy();
  expect(screen.queryByText("1 soigneur en face")).toBeNull();
});

test("le repère ne marque que la compétence à monter", () => {
  const { container } = render(<SkillMarker state={state} />);
  const slots = container.querySelectorAll(".ov-slot");
  expect(slots).toHaveLength(4);
  expect(slots[1].querySelector(".ov-ring")).toBeTruthy();
  expect(container.querySelectorAll(".ov-ring")).toHaveLength(1);
});
