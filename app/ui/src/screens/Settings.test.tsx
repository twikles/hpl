import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleSettings } from "../fixtures";
import { fakeBridge } from "../testing";
import Settings from "./Settings";

function renderSettings() {
  const bridge = fakeBridge(null, sampleSettings());
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("Réglages", () => {
  it("choosing Flash D and saving sends flashKey D", async () => {
    const bridge = renderSettings();
    const d = await screen.findByRole("button", { name: "D" });
    expect(d).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(d);
    expect(d).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ flashKey: "D" }));
    expect(await screen.findByText("Réglages enregistrés.")).toBeInTheDocument();
  });

  it("edits every field", async () => {
    const bridge = renderSettings();
    const url = await screen.findByLabelText("Adresse du serveur");
    expect(url).toHaveValue("http://localhost:8787");
    await userEvent.clear(url);
    await userEvent.type(url, "http://nas:8787");
    const key = screen.getByLabelText("Clé d'accès");
    expect(key).toHaveAttribute("type", "password");
    await userEvent.type(key, "s3cret");
    await userEvent.click(screen.getByLabelText("Import automatique"));
    await userEvent.click(screen.getByLabelText("Lancer au démarrage de Windows"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith({
      serverUrl: "http://nas:8787",
      accessKey: "s3cret",
      autoImport: false,
      flashKey: "F",
      launchAtStartup: false,
    });
  });

  it("accepts an address without http:// (plain text field)", async () => {
    const bridge = renderSettings();
    const url = await screen.findByLabelText("Adresse du serveur");
    expect(url).toHaveAttribute("type", "text");
    expect(url).toHaveAttribute("placeholder", "http://192.168.1.20:8787");
    await userEvent.clear(url);
    await userEvent.type(url, "192.168.1.20:8787");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ serverUrl: "192.168.1.20:8787" }));
  });
});
