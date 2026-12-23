import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleSettings } from "../fixtures";
import { followLanguage, takeReturnTab } from "../language-boot";
import { fakeBridge } from "../testing";
import Settings from "./Settings";

const apply = vi.hoisted(() => vi.fn());
vi.mock("../i18n", async (original) => ({ ...(await original<typeof import("../i18n")>()), applyLanguage: apply }));

beforeEach(() => {
  apply.mockClear();
  sessionStorage.clear();
});

const settingsScreen = () => {
  const bridge = fakeBridge(null, sampleSettings());
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  return bridge;
};
const chooseEnglish = async () => {
  await userEvent.click(await screen.findByRole("combobox", { name: "Langue" }));
  await userEvent.click(screen.getByRole("option", { name: "English" }));
};

describe("réglage de langue", () => {
  it("enregistre le choix puis recharge dans cette langue, sur les réglages", async () => {
    const bridge = settingsScreen();
    await chooseEnglish();
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ language: "en" }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith("en"));
    expect(takeReturnTab()).toBe("settings");
    expect(takeReturnTab()).toBeUndefined();
  });

  it("sans enregistrement réussi, ne recharge pas", async () => {
    const bridge = settingsScreen();
    bridge.setSettings.mockRejectedValue(new Error("disque plein"));
    await chooseEnglish();
    await screen.findByText("Impossible d'enregistrer les réglages.");
    expect(apply).not.toHaveBeenCalled();
  });

  it("au démarrage, la fenêtre suit le réglage enregistré", async () => {
    const bridge = fakeBridge(null, sampleSettings({ language: "en" }));
    await followLanguage(bridge);
    expect(apply).toHaveBeenCalledWith("en");
  });
});
