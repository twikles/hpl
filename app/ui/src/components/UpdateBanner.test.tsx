import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { fakeBridge } from "../testing";
import UpdateBanner from "./UpdateBanner";

function setup() {
  const bridge = fakeBridge(null);
  render(
    <BridgeContext.Provider value={bridge}>
      <UpdateBanner />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("UpdateBanner", () => {
  it("is hidden until an update is announced", () => {
    setup();
    expect(screen.queryByText(/Mise à jour/)).not.toBeInTheDocument();
  });

  it("shows the version and installs on click", async () => {
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    expect(screen.getByText("Mise à jour 0.2.0 disponible")).toBeInTheDocument();
    bridge.installUpdate.mockImplementation(() => new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: "Installer et redémarrer" }));
    expect(bridge.installUpdate).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole("button", { name: "Téléchargement…" });
    expect(busy).toBeDisabled();
  });

  it("shows a muted French error and allows retrying", async () => {
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    bridge.installUpdate.mockRejectedValueOnce("Impossible de joindre le serveur de mises à jour.");
    await userEvent.click(screen.getByRole("button", { name: "Installer et redémarrer" }));
    expect(await screen.findByText("Impossible de joindre le serveur de mises à jour.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Installer et redémarrer" })).toBeEnabled();
  });
});
