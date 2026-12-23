import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fakeBridge } from "../testing";
import OverlayEdit from "./OverlayEdit";

afterEach(cleanup);

describe("fenêtre de déplacement de l'overlay", () => {
  it("affiche un cadre nommé et suit la souris au clic gauche", () => {
    const bridge = fakeBridge(null);
    render(<OverlayEdit bridge={bridge} />);
    fireEvent.mouseDown(screen.getByText("Déplacez-moi"), { button: 0 });
    expect(bridge.dragOverlay).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByText("Déplacez-moi"), { button: 2 });
    expect(bridge.dragOverlay).toHaveBeenCalledTimes(1);
  });

  it("« Terminer » quitte le mode sans déplacer la fenêtre", async () => {
    const bridge = fakeBridge(null);
    render(<OverlayEdit bridge={bridge} />);
    const done = screen.getByRole("button", { name: "Terminer" });
    fireEvent.mouseDown(done, { button: 0 });
    fireEvent.click(done);
    expect(bridge.dragOverlay).not.toHaveBeenCalled();
    await waitFor(() => expect(bridge.setOverlayEditing).toHaveBeenCalledWith(false));
  });

  it("Échap quitte aussi le mode", () => {
    const bridge = fakeBridge(null);
    render(<OverlayEdit bridge={bridge} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(bridge.setOverlayEditing).toHaveBeenCalledWith(false);
  });
});
