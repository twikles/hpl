import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { OverlayView } from "./Overlay";

const item = (id: number, name: string, owned = false) => ({ id, name, owned, icon: "" });

test("montre le build, les contres avec leur raison et les objets déjà achetés", () => {
  render(
    <OverlayView
      state={{
        championName: "Caitlyn",
        start: [],
        build: [item(1, "Bottes", true)],
        counters: [{ item: item(2, "Anti-soin"), reason: "1 soigneur en face" }],
      }}
    />,
  );
  expect(screen.getByText("Caitlyn")).toBeTruthy();
  expect(screen.getByText("Bottes").closest("li")?.textContent).toContain("acheté");
  expect(screen.getByText("1 soigneur en face")).toBeTruthy();
});
