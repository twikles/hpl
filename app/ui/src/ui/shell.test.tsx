import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import { fakeBridge } from "../testing";
import css from "../theme-source";

describe("fenêtre principale", () => {
  it("monte la couche d'info-bulles et celle des notifications", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }))}>
        <App />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("navigation", { name: "Navigation" });
    expect(document.querySelectorAll(".ui-toasts")).toHaveLength(1);
    const probe = document.body.appendChild(document.createElement("button"));
    probe.dataset.tip = "explication";
    act(() => {
      fireEvent.keyDown(document.body, { key: "Tab" });
      fireEvent.focusIn(probe);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("explication");
    probe.remove();
  });

  it("Récap, En cours et Après-partie s'ouvrent comme les autres écrans", () => {
    for (const root of [".page.recap > *", ".page.live > *", ".page.history.postgame > *"]) {
      expect(css).toMatch(new RegExp(`${root.replace(/[.*]/g, "\\$&")}[^{}]*\\{ animation: rise var\\(--d-open\\) var\\(--ease\\) backwards`));
    }
    expect(css).toContain(".body[data-settled] :is(.page.recap, .page.live, .page.history.postgame) > * { animation: none; }");
  });
});
