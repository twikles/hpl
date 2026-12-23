import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { fakeBridge } from "./testing";
import { THEME_KEY } from "./theme-choice";

const show = () =>
  render(
    <BridgeContext.Provider value={fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }))}>
      <App />
    </BridgeContext.Provider>,
  );
const sheet = () => document.getElementById("theme-light");
const pick = async (name: string) => {
  await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
  await userEvent.click(await screen.findByRole("button", { name: "Avancé" }));
  await userEvent.click(screen.getByRole("combobox", { name: "Thème" }));
  await userEvent.click(screen.getByRole("option", { name }));
};

afterEach(() => {
  localStorage.clear();
  sheet()?.remove();
});

describe("thème", () => {
  it("sombre par défaut : aucune feuille en plus", async () => {
    show();
    await screen.findByRole("main");
    expect(sheet()).toBeNull();
  });

  it("clair : appliqué tout de suite, gardé, et retiré en revenant au sombre", async () => {
    show();
    await pick("Clair");
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    await userEvent.click(screen.getByRole("combobox", { name: "Thème" }));
    await userEvent.click(screen.getByRole("option", { name: "Sombre" }));
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it("est repris au lancement suivant", async () => {
    localStorage.setItem(THEME_KEY, "light");
    show();
    await waitFor(() => expect(sheet()).not.toBeNull());
  });
});
