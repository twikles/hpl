import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleSettings } from "../fixtures";
import type { Settings as SettingsT } from "../generated/Settings";
import { fakeBridge, type FakeBridge } from "../testing";
import Settings from "./Settings";

afterEach(cleanup);

async function open(over: Partial<SettingsT> = {}, prepare?: (b: FakeBridge) => void) {
  const bridge = fakeBridge(null, sampleSettings(over));
  prepare?.(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  await screen.findByRole("switch", { name: "Partie trouvée" });
  return bridge;
}
const toggle = (name: string) => screen.getByRole<HTMLInputElement>("switch", { name });
const button = (name: string) => screen.getByRole("button", { name });

describe("notifications une par une", () => {
  const names = ["Partie trouvée", "Import terminé", "Import incomplet"];

  it("sont grisées quand les notifications sont coupées", async () => {
    await open({ notifications: false });
    for (const n of names) expect(toggle(n).disabled).toBe(true);
  });

  it("se coupent une par une", async () => {
    const bridge = await open();
    for (const n of names) expect(toggle(n).disabled).toBe(false);
    fireEvent.click(toggle("Import terminé"));
    await waitFor(() =>
      expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ notifyImportDone: false, notifyReadyCheck: true })),
    );
  });
});

describe("déplacement de l'overlay", () => {
  it("entre dans le mode puis le quitte", async () => {
    const bridge = await open();
    fireEvent.click(button("Déplacer l'overlay"));
    await waitFor(() => expect(button("Terminer")).toBeTruthy());
    expect(bridge.setOverlayEditing).toHaveBeenCalledWith(true);
    fireEvent.click(button("Terminer"));
    await waitFor(() => expect(button("Déplacer l'overlay")).toBeTruthy());
    expect(bridge.setOverlayEditing).toHaveBeenLastCalledWith(false);
  });

  it("dit le refus pendant une partie", async () => {
    await open({}, (b) => b.setOverlayEditing.mockResolvedValue(false));
    fireEvent.click(button("Déplacer l'overlay"));
    await waitFor(() => expect(screen.getByText(/une partie est en cours/)).toBeTruthy());
    expect(button("Déplacer l'overlay")).toBeTruthy();
  });

  it("suit l'état annoncé par l'application", async () => {
    let tell: (editing: boolean) => void = () => {};
    await open({}, (b) => {
      b.getOverlayEditing.mockResolvedValue(true);
      b.onOverlayEditing.mockImplementation((cb) => {
        tell = cb;
        return () => {};
      });
    });
    await waitFor(() => expect(button("Terminer")).toBeTruthy());
    act(() => tell(false));
    expect(button("Déplacer l'overlay")).toBeTruthy();
  });

  it("réinitialise la position et le dit, ou dit l'échec", async () => {
    const bridge = await open();
    fireEvent.click(button("Réinitialiser la position"));
    await waitFor(() => expect(screen.getByText(/Position réinitialisée/)).toBeTruthy());
    bridge.resetOverlayPosition.mockRejectedValueOnce("x");
    fireEvent.click(button("Réinitialiser la position"));
    await waitFor(() => expect(screen.getByText(/n'a pas abouti/)).toBeTruthy());
  });

  it("règle la taille : 0 vaut 100 %, enregistrée au relâchement seulement", async () => {
    const bridge = await open({ overlayScale: 0 });
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Taille de l'overlay" });
    expect([slider.min, slider.max, slider.value]).toEqual(["70", "150", "100"]);
    fireEvent.change(slider, { target: { value: "120" } });
    expect(screen.getByText(/^120\s%$/)).toBeTruthy();
    expect(slider.getAttribute("aria-valuetext")).toMatch(/^120\s%$/);
    expect(bridge.setSettings).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    await waitFor(() => expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ overlayScale: 120 })));
    fireEvent.blur(slider);
    expect(bridge.setSettings).toHaveBeenCalledTimes(1);
  });
});

describe("overlay : contenu, style et aperçu", () => {
  it("panneau détaillé et fond opaque sont désactivés par défaut et s'enregistrent ; un aperçu est montré", async () => {
    const bridge = await open();
    for (const [name, key] of [["Runes, sorts et compétences dans l'overlay", "overlayDetails"], ["Fond opaque de l'overlay", "overlaySolid"]] as const) {
      expect(toggle(name).checked).toBe(false);
      fireEvent.click(toggle(name));
      await waitFor(() => expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: true })));
    }
    expect(screen.getByRole("figure", { name: "Aperçu de l'overlay" })).toBeTruthy();
  });
});
