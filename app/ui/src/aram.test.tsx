// ARAM et Arène : jamais le build de la Faille à l'écran, et on dit ce qui est importé.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleSettings, sampleState } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge } from "./testing";

function show(state: AppState) {
  const bridge = fakeBridge(state, sampleSettings());
  const catalog = sampleCatalog();
  bridge.getCatalog.mockResolvedValue({ ...catalog, itemNames: { ...catalog.itemNames, 6655: "Luden" }, spellNames: { ...catalog.spellNames, 4: "Saut éclair", 32: "Marque" } });
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const aram = (changes: Partial<AppState> = {}) =>
  sampleState({
    queueId: 450,
    stats: null,
    role: null,
    loading: false,
    offRift: { mode: "aram", build: { championId: 103, patch: "26.10", games: 80, lowData: false, spells: [4, 32], items: [6655] } },
    ...changes,
  });

afterEach(() => localStorage.clear());

describe("hors de la Faille", () => {
  it("montre le build ARAM et dit que les runes ne sont pas importées", async () => {
    show(aram());
    expect(await screen.findByText("Luden")).toBeTruthy();
    expect(screen.getByText("Marque")).toBeTruthy();
    expect(screen.getByText(/La page de runes n'est pas importée/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Importer sorts et objets" })).toBeTruthy();
  });

  it("dit qu'il n'y a rien à importer quand le serveur n'a pas de build ARAM", async () => {
    show(aram({ offRift: { mode: "aram", build: null }, statsError: "no_data" }));
    expect(await screen.findByText(/rien n'est importé/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Importer sorts et objets" })).toBeNull();
  });

  it("dit qu'il n'y a rien pour l'Arène", async () => {
    show(aram({ queueId: 1700, offRift: { mode: "arena", build: null } }));
    expect(await screen.findByText(/Arène : rien n'est importé/)).toBeTruthy();
  });
});
