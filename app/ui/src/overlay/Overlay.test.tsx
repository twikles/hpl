import type { OverlayState } from "../generated/OverlayState";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import capability from "../../../src-tauri/capabilities/overlay.json";
import { OverlayPanel } from "./Overlay";

const item = (id: number, name: string) => ({ id, name, icon: "", gold: 1100 });

const state = {
  championName: "Caitlyn",
  start: [],
  build: [item(1, "Bottes")],
};

test("le panneau montre les objets, sans texte en trop", () => {
  render(<OverlayPanel state={state} />);
  expect(screen.getByText("Bottes")).toBeTruthy();
});

test("la fenêtre de l'overlay ne peut qu'écouter les évènements", () => {
  expect(capability.windows).toEqual(["overlay"]);
  expect(capability.permissions).toEqual(["core:event:allow-listen", "core:event:allow-unlisten"]);
});

const tile = (id: number, name: string) => ({ id, name, icon: "", gold: 0 });

test("fond opaque choisi", () => {
  const { container } = render(<OverlayPanel state={{ ...state, solid: true }} />);
  expect(container.querySelector("main")).toHaveClass("ov-solid");
});

const full: OverlayState = {
  championName: "Ahri",
  start: [tile(1, "Anneau"), tile(2, "Potion")],
  boots: tile(6, "Sorcier"),
  build: [tile(3, "Compagnon"), tile(4, "Flamme"), tile(5, "Sablier")],
  late: [tile(7, "Coiffe"), tile(13, "Voile")],
  skillOrder: [{ key: "Q", icon: "q.png" }, { key: "W" }, { key: "E" }],
  skillPath: ["Q", "E", "W", "Q", "Q", "R", "Q", "W", "Q", "W", "R"],
};

test("deux rangées : le départ, puis bottes, cœur, 4e et 5e dans l'ordre", () => {
  render(<OverlayPanel state={full} />);
  expect(screen.getByRole("region", { name: "Départ" })).toHaveTextContent("AnneauPotion");
  expect(screen.getByRole("region", { name: "Build le plus joué" })).toHaveTextContent("SorcierCompagnonFlammeSablierCoiffeVoile");
  expect(screen.getAllByRole("region")).toHaveLength(3);
});

test("compétences : l'ordre en icônes puis une lettre par niveau, 11 au plus", () => {
  const { container } = render(<OverlayPanel state={full} />);
  const order = [...container.querySelectorAll(".ov-order li")];
  expect(order.map((li) => li.textContent)).toEqual(["Q", "W", "E"]);
  expect(order[0]!.querySelector("img")).toHaveAttribute("src", "q.png");
  expect([...container.querySelectorAll(".ov-path li")].map((li) => li.textContent).join("")).toBe("QEWQQRQWQWR");
});

test("aucun texte visible hors les lettres des compétences, aucun taux", () => {
  const { container } = render(<OverlayPanel state={full} />);
  const seen = container.cloneNode(true) as HTMLElement;
  seen.querySelectorAll(".sr-only").forEach((e) => e.remove());
  expect(seen.textContent).toMatch(/^[QWER]+$/);
});

test("sans parcours connu : seul l'ordre des compétences", () => {
  const { container } = render(<OverlayPanel state={{ ...full, skillPath: undefined }} />);
  expect(container.querySelectorAll(".ov-order li")).toHaveLength(3);
  expect(container.querySelector(".ov-path")).toBeNull();
});

test("déverrouillé : le panneau dit comment le reverrouiller", () => {
  render(<OverlayPanel state={{ ...state, unlocked: true }} />);
  expect(screen.getByText(/Alt\+B pour verrouiller/)).toBeTruthy();
});
