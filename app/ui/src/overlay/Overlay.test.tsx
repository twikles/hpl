import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { OverlayPanel } from "./Overlay";

const item = (id: number, name: string) => ({ id, name, icon: "", gold: 1100 });

const state = {
  championName: "Caitlyn",
  start: [],
  build: [item(1, "Bottes")],
  counters: [{ item: item(2, "Anti-soin"), reason: "1 soigneur en face" }],
};

test("le panneau montre les objets, sans texte en trop", () => {
  render(<OverlayPanel state={state} />);
  expect(screen.getByText("Bottes")).toBeTruthy();
  expect(screen.getByText("Anti-soin")).toBeTruthy();
  expect(screen.queryByText("1 soigneur en face")).toBeNull();
});
