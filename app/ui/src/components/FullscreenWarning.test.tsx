import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleSettings } from "../fixtures";
import { fakeBridge } from "../testing";
import FullscreenWarning from "./FullscreenWarning";

afterEach(cleanup);

async function shown(overlay: boolean, fullscreen: boolean | null) {
  const bridge = fakeBridge(null, sampleSettings({ overlayEnabled: overlay }));
  bridge.getGameFullscreen.mockResolvedValue(fullscreen);
  render(
    <BridgeContext.Provider value={bridge}>
      <FullscreenWarning onSettings={() => {}} />
    </BridgeContext.Provider>,
  );
  await new Promise((r) => setTimeout(r, 20));
  return screen.queryByRole("alert") !== null;
}

it("prévient seulement si l'overlay est demandé et le jeu en plein écran", async () => {
  expect(await shown(true, true)).toBe(true);
  cleanup();
  expect(await shown(true, false)).toBe(false);
  cleanup();
  expect(await shown(true, null)).toBe(false);
  cleanup();
  expect(await shown(false, true)).toBe(false);
});
