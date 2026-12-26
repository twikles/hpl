import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleKit, sampleState } from "./fixtures";
import type { Tab } from "./tabs";
import { fakeBridge } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));
const remote = () => [...document.querySelectorAll<HTMLImageElement>('img[src^="https://"]')];

async function open(tab: Tab) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
  bridge.getCatalog.mockResolvedValue(sampleCatalog());
  bridge.getChampionKit.mockResolvedValue(sampleKit());
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );
  await wait();
}

/** Data Dragon injoignable : le navigateur dessinerait une image cassée. */
function breakImages() {
  expect(remote().length).toBeGreaterThan(0);
  remote().forEach((img) => fireEvent.error(img));
  // L'illustration de fond est retentée une fois, sans lecture de sa couleur.
  remote().forEach((img) => {
    expect(img.closest(".scene")).not.toBeNull();
    fireEvent.error(img);
  });
}

describe("images en panne", () => {
  it.each(["tierlist", "ladder", "studio", "live"] as const)("%s : aucune image cassée ne reste", async (tab) => {
    await open(tab);
    breakImages();
    expect(remote()).toEqual([]);
  });

  it("fiche champion : ni les compétences ni les cartes ne restent cassées, le nom reste", async () => {
    await open("tierlist");
    await userEvent.click((await screen.findAllByRole("button", { name: /Ahri/ }))[0]!);
    await wait();
    breakImages();
    expect(remote()).toEqual([]);
    expect(screen.getByRole("heading", { level: 2, name: "Ahri" })).toBeInTheDocument();
    expect(document.querySelectorAll(".cp-kit img")).toHaveLength(0);
  });
});
