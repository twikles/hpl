import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge } from "./testing";
import type { Tab } from "./tabs";

beforeEach(() => localStorage.clear());

const button = () => screen.getByRole("button", { name: "Recharger l'écran" });
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));

async function open(initialTab: Tab, state = sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null })) {
  const bridge = fakeBridge(state);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  await settle();
  await settle();
  return bridge;
}

const main = () => document.querySelector(".body > main")!;

describe("rafraîchir plusieurs fois de suite", () => {
  it.each<Tab>(["home", "profile", "history", "tierlist", "ladder", "live", "recap", "studio"])("%s : l'écran affiché ne bouge pas", async (tab) => {
    const bridge = await open(tab);
    const before = main();
    const text = before.textContent;
    // Plus rien ne répond : ce qui est montré doit rester.
    const never = () => new Promise<never>(() => {});
    for (const m of ["getProfile", "refreshProfile", "getHistory", "getTierlist", "getLeaderboard", "getLiveGame", "getRecap", "getStudio", "getStudioOverview", "getLp"] as const)
      (bridge[m] as unknown as ReturnType<typeof vi.fn>).mockImplementation(never);
    for (let i = 0; i < 4; i++) {
      fireEvent.click(button());
      await settle();
      expect(main()).toBe(before);
      expect(main().textContent).toBe(text);
    }
  });

  it("Sélection : le build reste affiché", async () => {
    const bridge = await open("selection", sampleState());
    const before = main();
    const text = before.textContent;
    const never = () => new Promise<never>(() => {});
    bridge.getChampionKit.mockImplementation(never);
    bridge.getChampionDetails.mockImplementation(never);
    fireEvent.click(button());
    await settle();
    expect(main()).toBe(before);
    expect(main().textContent).toBe(text);
  });

  it("une seule relecture du profil à la fois, jamais remplacée par l'ancienne réponse", async () => {
    const bridge = await open("profile");
    let done = () => {};
    const old = await bridge.getProfile("Lavande", "EUW");
    bridge.refreshProfile.mockImplementation(() => new Promise((r) => (done = () => r({ ...old, summonerLevel: 999 }))));
    const reads = bridge.getProfile.mock.calls.length;
    for (let i = 0; i < 5; i++) fireEvent.click(button());
    expect(bridge.refreshProfile).toHaveBeenCalledTimes(1);
    expect(bridge.getProfile).toHaveBeenCalledTimes(reads);
    await act(async () => done());
    fireEvent.click(button());
    expect(bridge.refreshProfile).toHaveBeenCalledTimes(2);
  });

  it("F5 et Ctrl+R rechargent l'écran, pas la fenêtre", async () => {
    const bridge = await open("tierlist");
    for (const key of [{ key: "F5" }, { key: "r", ctrlKey: true }]) {
      const reads = bridge.getTierlist.mock.calls.length;
      expect(fireEvent.keyDown(window, key)).toBe(false);
      await waitFor(() => expect(bridge.getTierlist.mock.calls.length).toBeGreaterThan(reads));
    }
  });
});
