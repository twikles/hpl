import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleRecordings, sampleSettings } from "../fixtures";
import type { RecordingStatus } from "../generated/RecordingStatus";
import type { Settings as SettingsT } from "../generated/Settings";
import { fakeBridge, type FakeBridge, settingsPage } from "../testing";
import Settings from "./Settings";

afterEach(cleanup);

const status = (over: Partial<RecordingStatus> = {}): RecordingStatus => ({ state: "waiting", usedBytes: 532_500_000, maxBytes: 20_000_000_000, ...over });

async function open(over: Partial<SettingsT> = {}, prepare?: (b: FakeBridge) => void) {
  const bridge = fakeBridge(null, sampleSettings(over));
  prepare?.(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  await settingsPage("Enregistrements");
  await screen.findByRole("switch", { name: "Enregistrer les parties" });
  return bridge;
}
const text = () => document.body.textContent!.replace(/\s/g, " ");

describe("enregistrement des parties", () => {
  it("est coupé par défaut, dit ce qu'il fait et qu'il est expérimental", async () => {
    const bridge = await open();
    const box = screen.getByRole<HTMLInputElement>("switch", { name: "Enregistrer les parties" });
    expect(box.checked).toBe(false);
    expect(screen.queryByRole("switch", { name: "Ne garder que des clips" })).toBeNull();
    fireEvent.click(box);
    await waitFor(() => expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ recordingEnabled: true })));
    await settingsPage("Enregistrements", { advanced: true });
    for (const part of ["expérimental", "fenêtre du jeu", "sans son", "5 minutes", "Vidéos\\HPL", "n'efface rien", "10 Go libres"]) expect(text().toLowerCase()).toContain(part.toLowerCase());
  });

  it("propose la place maximale, 0 valant 20 Go", async () => {
    const bridge = await open({ recordingEnabled: true, recordingMaxGb: 0 });
    await settingsPage("Enregistrements", { advanced: true });
    fireEvent.click(screen.getByRole("combobox", { name: "Place maximale" }));
    expect(screen.getByRole("option", { name: "20 Go" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "50 Go" }));
    await waitFor(() => expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ recordingMaxGb: 50 })));
    await waitFor(() => expect(text()).toContain("sur 50 Go"));
  });

  it("montre l'état, la place utilisée et les fichiers, et suit les changements", async () => {
    let tell: (s: RecordingStatus) => void = () => {};
    const bridge = await open({ recordingEnabled: true }, (b) => {
      b.getRecordingStatus.mockResolvedValue(status());
      b.listRecordings.mockResolvedValue(sampleRecordings());
      b.onRecording.mockImplementation((cb) => {
        tell = cb;
        return () => {};
      });
    });
    await waitFor(() => expect(text()).toContain("En attente d'une partie."));
    expect(text()).toContain("0,5 Go sur 20 Go");
    expect(screen.getByText("HPL_2026-12-23_21-14-02_002.mp4")).toBeTruthy();
    expect(text()).toContain("0,2 Go");
    const before = bridge.listRecordings.mock.calls.length;
    for (const [state, expected] of [
      ["recording", "Enregistrement en cours."],
      ["quota", "Place pleine"],
      ["disk_low", "Disque presque plein"],
      ["failed", "a échoué pour cette partie"],
    ] as const) {
      act(() => tell(status({ state })));
      expect(text()).toContain(expected);
    }
    expect(bridge.listRecordings.mock.calls.length).toBeGreaterThan(before);
  });

  it("dit qu'il n'y a aucun fichier, limite la liste à dix et ouvre le dossier", async () => {
    const bridge = await open();
    expect(screen.getByText("Aucun enregistrement.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir le dossier" }));
    expect(bridge.openRecordingsFolder).toHaveBeenCalled();
    bridge.openRecordingsFolder.mockRejectedValueOnce("x");
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir le dossier" }));
    await waitFor(() => expect(text()).toContain("Le dossier n'a pas pu être ouvert."));
    cleanup();
    await open({}, (b) =>
      b.listRecordings.mockResolvedValue(Array.from({ length: 13 }, (_, i) => ({ name: `HPL_${i}.mp4`, bytes: 1_000_000_000, modifiedMs: 0 }))),
    );
    await waitFor(() => expect(screen.getByText("et 3 autres dans le dossier")).toBeTruthy());
    expect(screen.getAllByText(/^HPL_\d+\.mp4$/)).toHaveLength(10);
  });
});

describe("clips et qualité", () => {
  it("clips seulement, durée et qualité s'enregistrent ; les raccourcis sont dits", async () => {
    const bridge = await open({ recordingEnabled: true });
    await settingsPage("Enregistrements", { advanced: true });
    expect(text()).toContain("Ctrl+F10");
    expect(text()).toContain("Ctrl+F9");
    fireEvent.click(screen.getByRole("switch", { name: "Ne garder que des clips" }));
    await waitFor(() => expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ recordingClipsOnly: true })));
    fireEvent.click(screen.getByRole("combobox", { name: "Durée d'un clip" }));
    expect(screen.getByRole("option", { name: "2 min" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "5 min" }));
    await waitFor(() => expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ recordingClipMinutes: 5 })));
    fireEvent.click(screen.getByRole("combobox", { name: "Qualité" }));
    fireEvent.click(screen.getByRole("option", { name: /^Fluide/ }));
    await waitFor(() => expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ recordingQuality: 2 })));
  });
});
