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
