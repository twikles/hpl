import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge, openScreen, withTierTable } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));
const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".cp-roles button[aria-pressed='true']")].map((b) => b.dataset.tip);
const name = () => document.querySelector("main.champion h2 em")?.textContent;
const side = async (label: string) => {
  await openScreen(label);
  await wait();
};

function open() {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="tierlist" />
    </BridgeContext.Provider>,
  );
  return bridge;
}
const row = async (i: number) => {
  fireEvent.click(within(await screen.findByRole("table")).getAllByRole("row")[i + 1]!);
  await wait();
};

withTierTable();

describe("voie de la fiche champion", () => {
  it("la ligne de la tier list ouvre sa propre voie", async () => {
    open();
    await row(3);
    expect(name()).toBe("Ahri");
    expect(pressed()).toEqual(["Support"]);
  });

  it("« Précédent » rend à chaque champion sa voie", async () => {
    open();
    await row(3);
    await side("Tier list");
    await row(1);
    const [other, lane] = [name(), pressed()];
    expect(other).not.toBe("Ahri");
    const back = () => userEvent.click(screen.getByRole("button", { name: /précédent/i }));
    await back();
    await back();
    await wait();
    expect(name()).toBe("Ahri");
    expect(pressed()).toEqual(["Support"]);
    await userEvent.click(screen.getByRole("button", { name: /suivant/i }));
    await userEvent.click(screen.getByRole("button", { name: /suivant/i }));
    await wait();
    expect([name(), pressed()]).toEqual([other, lane]);
  });
});
