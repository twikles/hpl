import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import { fakeBridge } from "../testing";
import UpdateBanner from "./UpdateBanner";

const PILL = "Mise à jour 0.2.0 disponible";
const RESTART = "Redémarrer pour mettre à jour";

function setup(found: { version: string; notes: string | null } | null = null) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
  bridge.getUpdateStatus.mockResolvedValue(found);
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

  it("demande l'état au montage, sans attendre l'évènement", async () => {
    setup({ version: "0.2.0", notes: null });
    expect(await screen.findByText("Mise à jour 0.2.0 disponible")).toBeInTheDocument();
  });

  it("montre ce qui a changé à la demande", async () => {
    setup({ version: "0.2.0", notes: "HPL v0.2.0\n- Fiche champion\n- Correctif des runes\n" });
    const toggle = await screen.findByRole("button", { name: PILL });
    expect(screen.queryByText("Fiche champion")).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Fiche champion", "Correctif des runes"]);
  });

  it.each(["readyCheck", "champSelect", "inProgress", { other: "GameStart" }] as const)("rien ne s'affiche en %j, puis revient à la fin", (phase) => {
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    act(() => bridge.emit(sampleState({ lcu: "connected", phase })));
    expect(screen.queryByText(/Mise à jour/)).not.toBeInTheDocument();
    act(() => bridge.emit(sampleState({ lcu: "connected", phase: "endOfGame" })));
    expect(screen.getByText("Mise à jour 0.2.0 disponible")).toBeInTheDocument();
  });

  it("la sélection vue par le client suffit à le cacher", () => {
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    act(() => bridge.emit(sampleState({ lcu: "champ_select", phase: "idle" })));
    expect(screen.queryByText(/Mise à jour/)).not.toBeInTheDocument();
  });

  it("installs on click", async () => {
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    bridge.installUpdate.mockImplementation(() => new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: PILL }));
    await userEvent.click(screen.getByRole("button", { name: RESTART }));
    expect(bridge.installUpdate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Téléchargement…" })).toBeDisabled();
  });

  it("shows a muted French error and allows retrying", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bridge = setup();
    act(() => bridge.emitUpdate({ version: "0.2.0", notes: null }));
    bridge.installUpdate.mockRejectedValueOnce("Impossible de joindre le serveur de mises à jour.");
    await userEvent.click(screen.getByRole("button", { name: PILL }));
    await userEvent.click(screen.getByRole("button", { name: RESTART }));
    expect(await screen.findByText("Impossible de joindre le serveur de mises à jour.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: RESTART })).toBeEnabled();
  });
});
