import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "./bridge";
import Legal from "./components/Legal";
import { sampleState } from "./fixtures";
import { RIOT_NOTICE } from "./i18n/riot";
import { fakeBridge } from "./testing";

describe("mention légale", () => {
  it("affiche le texte de Riot et ouvre les deux pages", async () => {
    const bridge = fakeBridge(sampleState());
    render(
      <BridgeContext.Provider value={bridge}>
        <Legal />
      </BridgeContext.Provider>,
    );
    expect(screen.getByText(RIOT_NOTICE)).toHaveAttribute("lang", "en");
    await userEvent.click(screen.getByRole("button", { name: "Conditions d'utilisation" }));
    await userEvent.click(screen.getByRole("button", { name: "Confidentialité" }));
    expect(bridge.openLegal.mock.calls).toEqual([["terms"], ["privacy"]]);
  });
});
