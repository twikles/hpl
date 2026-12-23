import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import MatchDetail from "./components/match/MatchDetail";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleSettings, sampleState, withScores } from "./fixtures";
import { fakeBridge } from "./testing";

describe("écart à la moyenne", () => {
  beforeEach(() => localStorage.clear());

  const show = () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    const bridge = fakeBridge(sampleState(), sampleSettings());
    const history = vi.fn(() => Promise.resolve(h));
    bridge.getHistory.mockImplementation(history);
    render(
      <BridgeContext.Provider value={bridge}>
        <MatchDetail open={{ match: h.matches[0]!, scores: h.scores[0]!.players, puuid: ME_PUUID }} catalog={sampleCatalog()} rank={null} lp={null} onPlayer={() => {}} />
      </BridgeContext.Provider>,
    );
    return history;
  };

  it("désactivé par défaut : aucune lecture d'historique", () => {
    const history = show();
    expect(screen.getByRole("button", { name: "Écart à la moyenne" })).toHaveAttribute("aria-pressed", "false");
    expect(history).not.toHaveBeenCalled();
  });

  it("activé : des écarts signés, et le choix est gardé", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Écart à la moyenne" }));
    const band = screen.getByRole("list", { name: "Chiffres clés" });
    expect(await within(band).findAllByText(/^[+−±-]/)).not.toHaveLength(0);
    expect(band).toHaveTextContent(/sur \d+ parties/);
    expect(localStorage.getItem("hpl.vsAverage")).toBe("1");
  });
});
