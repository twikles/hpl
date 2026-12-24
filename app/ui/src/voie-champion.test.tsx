import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));
const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".cp-roles button[aria-pressed='true']")].map((b) => b.dataset.tip);
const name = () => document.querySelector("main.champion h2 em")?.textContent;
const side = async (label: RegExp) => {
  await userEvent.click([...document.querySelectorAll<HTMLButtonElement>(".sidebar button.nav-item")].find((b) => label.test(b.getAttribute("aria-label") ?? ""))!);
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
    localStorage.setItem("hpl.lastSelection", JSON.stringify({ id: 266, name: "Aatrox", role: "top" }));
    await side(/lection/);
    await userEvent.click(screen.getByRole("button", { name: /Aatrox/ }));
    await wait();
    expect(pressed()).toEqual(["Top"]);
    const back = () => userEvent.click(screen.getByRole("button", { name: /précédent/i }));
    await back();
    await back();
    await wait();
    expect(name()).toBe("Ahri");
    expect(pressed()).toEqual(["Support"]);
    localStorage.clear();
  });

  it("une voie que le champion ne joue pas laisse place à sa plus jouée", async () => {
    open();
    localStorage.setItem("hpl.lastSelection", JSON.stringify({ id: 266, name: "Aatrox", role: "support" }));
    await side(/lection/);
    await userEvent.click(screen.getByRole("button", { name: /Aatrox/ }));
    await wait();
    expect(pressed()).toEqual(["Top"]);
    localStorage.clear();
  });
});
