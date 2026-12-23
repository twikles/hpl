import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "./bridge";
import Podium from "./components/ladder/Podium";
import UpdateBanner from "./components/UpdateBanner";
import { sampleCatalog, sampleLadder, sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

describe("petites corrections", () => {
  it("podium d'une autre région : des noms, pas des boutons sans effet", () => {
    render(<Podium entries={sampleLadder().podium} region="KR" catalog={sampleCatalog()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("bandeau de mise à jour : rien si la partie était déjà en cours au montage", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "inProgress" }), undefined, { replay: false });
    bridge.getUpdateStatus.mockResolvedValue({ version: "9.9.9", notes: null });
    render(
      <BridgeContext.Provider value={bridge}>
        <UpdateBanner />
      </BridgeContext.Provider>,
    );
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(screen.queryByText(/9\.9\.9/)).not.toBeInTheDocument();
  });

});
