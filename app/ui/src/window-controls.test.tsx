import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { fakeBridge } from "./testing";

describe("window buttons of the frameless window", () => {
  const show = () => {
    const bridge = fakeBridge(null);
    bridge.minimizeWindow = vi.fn(() => Promise.resolve());
    bridge.toggleMaximizeWindow = vi.fn(() => Promise.resolve());
    bridge.closeWindow = vi.fn(() => Promise.resolve());
    const view = render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    return { bridge, view };
  };

  it("minimizes, maximizes and closes through the bridge", () => {
    const { bridge } = show();
    fireEvent.click(screen.getByRole("button", { name: "Réduire la fenêtre" }));
    fireEvent.click(screen.getByRole("button", { name: "Agrandir ou restaurer la fenêtre" }));
    // « Fermer » demande la fermeture : le cœur décide (zone de notification ou sortie).
    fireEvent.click(screen.getByRole("button", { name: "Fermer la fenêtre" }));
    expect(bridge.minimizeWindow).toHaveBeenCalledOnce();
    expect(bridge.toggleMaximizeWindow).toHaveBeenCalledOnce();
    expect(bridge.closeWindow).toHaveBeenCalledOnce();
  });

  it("lets the window be dragged by the empty parts of the header", () => {
    const { view } = show();
    const header = view.container.querySelector("header")!;
    expect(header).toHaveAttribute("data-tauri-drag-region");
    for (const spacer of header.querySelectorAll(":scope > .spacer, :scope > img")) {
      expect(spacer).toHaveAttribute("data-tauri-drag-region");
    }
    expect(screen.getByRole("button", { name: "Réduire la fenêtre" })).not.toHaveAttribute("data-tauri-drag-region");
  });
});
