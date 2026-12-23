import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleSettings, sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null });
const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));

function open(region: "euw" | "kr") {
  const bridge = fakeBridge(idle(), sampleSettings({ region }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("région des réglages", () => {
  it("le profil porte le badge KR en région Corée", async () => {
    open("kr");
    await userEvent.click(await screen.findByRole("button", { name: /^Ouvrir le profil de/ }));
    await wait();
    expect(document.querySelector("main.profile .dhero-region")?.textContent).toBe("KR");
  });

  it("la recherche relit le classement après un changement de région", async () => {
    const bridge = open("euw");
    const search = async () => {
      await userEvent.keyboard("{Control>}k{/Control}");
      await wait();
      await userEvent.type(screen.getByRole("combobox"), "jou");
      await wait();
      await userEvent.keyboard("{Escape}");
    };
    await search();
    const before = bridge.getLeaderboard.mock.calls.length;
    bridge.getSettings.mockResolvedValue(sampleSettings({ region: "kr" }));
    await search();
    expect(bridge.getLeaderboard.mock.calls.length).toBe(before + 1);
  });
});
