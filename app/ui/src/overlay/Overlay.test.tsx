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

const lane = (role: "top" | "adc", diff: number, mine = false) => ({
  role,
  allyName: `Allié ${role}`,
  allyIcon: "",
  enemyName: `Adverse ${role}`,
  enemyIcon: "",
  diff,
  mine,
});

test("l'écart d'or se lit par voie et se dit estimé", () => {
  render(<OverlayPanel state={{ ...state, matchups: [lane("top", 800), lane("adc", -1200, true)] }} />);
  expect(screen.getByRole("region", { name: "Écart d'or (estimé sur les objets)" })).toBeTruthy();
  expect(screen.getByText("Estimation d'après les objets")).toBeTruthy();
  expect(screen.getByText("+800")).toBeTruthy();
  expect(screen.getByText("-1,2k")).toBeTruthy();
});

test("écart d'or seul : ni build ni « pas de build »", () => {
  render(<OverlayPanel state={{ ...state, build: [], buildHidden: true, matchups: [lane("top", 0)] }} />);
  expect(screen.queryByText("Pas de build disponible.")).toBeNull();
  expect(screen.queryByRole("region", { name: "Build conseillé" })).toBeNull();
  expect(screen.getByText("0")).toBeTruthy();
});

test("la fenêtre de l'overlay ne peut qu'écouter les évènements", () => {
  expect(capability.windows).toEqual(["overlay"]);
  expect(capability.permissions).toEqual(["core:event:allow-listen", "core:event:allow-unlisten"]);
});

test("les effets d'objectifs disent l'équipe et le temps restant", () => {
  render(<OverlayPanel state={{ ...state, objectives: [{ kind: "baron", ally: false, remainingS: 125, players: [{ name: "Ahri", icon: "", has: true }, { name: "Zed", icon: "", has: false }] }] }} />);
  expect(screen.getByText("Nashor")).toBeTruthy();
  expect(screen.getByText("Ennemis")).toBeTruthy();
  expect(screen.getByText("2:05")).toBeTruthy();
  expect(screen.getByText("Ahri : a l'effet")).toBeTruthy();
  expect(screen.getByText("Zed : sans effet")).toBeTruthy();
});

const tile = (id: number, name: string) => ({ id, name, icon: "", gold: 0 });

test("panneau détaillé : runes, sorts et ordre des compétences, sur fond choisi", () => {
  const { container } = render(
    <OverlayPanel state={{ ...state, runes: [tile(8112, "Électrocution")], spells: [tile(4, "Saut éclair")], skillOrder: ["Q", "E", "W"], skillPath: ["Q", "W", "E"], solid: true }} />,
  );
  expect(screen.getByRole("region", { name: "Runes" })).toHaveTextContent("Électrocution");
  expect(screen.getByRole("region", { name: "Sorts d'invocateur" })).toHaveTextContent("Saut éclair");
  expect(screen.getByRole("region", { name: "Ordre des compétences" })).toHaveTextContent("Q > E > W");
  expect(container.querySelector("main")).toHaveClass("ov-solid");
});

test("déverrouillé : le panneau dit comment le reverrouiller", () => {
  render(<OverlayPanel state={{ ...state, unlocked: true }} />);
  expect(screen.getByText(/Alt\+B pour verrouiller/)).toBeTruthy();
});
