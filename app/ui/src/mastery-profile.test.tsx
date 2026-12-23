import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleMastery, sampleState } from "./fixtures";
import { fakeBridge, type FakeBridge } from "./testing";

beforeEach(() => localStorage.clear());

const bridge = () => {
  const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  b.getChampionMastery.mockResolvedValue(sampleMastery());
  return b;
};
const show = async (b: FakeBridge) => {
  render(
    <BridgeContext.Provider value={b}>
      <App />
    </BridgeContext.Provider>,
  );
  const box = await screen.findByRole("region", { name: "Performance par champion" });
  await act(() => new Promise<void>((r) => setTimeout(r, 100)));
  return box;
};
const tips = (box: HTMLElement) => [...box.querySelectorAll("[title]")].map((e) => e.getAttribute("title")!);

describe("maîtrise sur le profil", () => {
  it("au survol d'un champion, pour le compte connecté au client", async () => {
    const box = await show(bridge());
    expect(tips(box).some((tip) => /Maîtrise 21 · 243\s800 points/.test(tip))).toBe(true);
  });

  it("jamais pour un autre compte que celui du client : ce ne serait pas la sienne", async () => {
    const b = bridge();
    b.getMyRiotId.mockResolvedValue({ riotId: { gameName: "Quelquun", tagLine: "EUW" }, source: "client" });
    const box = await show(b);
    expect(tips(box).some((tip) => tip.includes("Maîtrise"))).toBe(false);
  });
});
