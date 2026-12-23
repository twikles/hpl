import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import { diagnostic } from "./components/settings/diagnostic";
import { sampleSettings, sampleState } from "./fixtures";
import Settings from "./screens/Settings";
import { fakeBridge } from "./testing";

describe("diagnostic", () => {
  it("versions et états, rien de personnel", () => {
    const text = diagnostic({ version: "9.9.9", state: sampleState({ lcu: "connected", patch: "16.24" }), language: "fr", system: "Windows NT 10.0" });
    expect(text).toContain("HPL 9.9.9");
    expect(text).toContain("16.24");
    expect(text).toContain("connected");
    expect(text).toContain("Windows NT 10.0");
    expect(text).not.toMatch(/Lavande|http|key|clé/i);
  });

  it("le bouton des Réglages copie le texte et le dit", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    const bridge = fakeBridge(sampleState(), sampleSettings());
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings state={sampleState()} />
      </BridgeContext.Provider>,
    );
    await user.type(await screen.findByRole("searchbox"), "diagnostic");
    await user.click(await screen.findByRole("button", { name: "Copier" }));
    expect(write).toHaveBeenCalledWith(expect.stringContaining("HPL "));
    expect(await screen.findByText("Copié")).toBeInTheDocument();
  });
});
