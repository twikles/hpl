import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleHistory, sampleState } from "./fixtures";
import { fakeBridge } from "./testing";

beforeEach(() => localStorage.clear());

async function open() {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getPlayerMastery.mockResolvedValue(Array.from({ length: 999 }, (_, i) => ({ championId: i + 1, level: 7, points: 123456 })));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await waitFor(() => expect(bridge.getHistory).toHaveBeenCalled());
  await act(async () => {});
  return bridge;
}
const reload = () => userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));

describe("« Recharger l'écran » sur mon profil", () => {
  it("fait relire le rang par le serveur, puis les parties", async () => {
    const bridge = await open();
    const [profiles, pages] = [bridge.getProfile.mock.calls.length, bridge.getHistory.mock.calls.length];
    let done = () => {};
    bridge.refreshProfile.mockImplementation((g, t) => new Promise((r) => (done = () => r(bridge.getProfile(g, t)))));
    await reload();
    expect(bridge.refreshProfile).toHaveBeenCalledWith("Lavande", "EUW");
    // Les parties ne sont relues qu'une fois le serveur à jour.
    expect(bridge.getHistory.mock.calls.length).toBe(pages);
    await act(async () => done());
    await waitFor(() => expect(bridge.getHistory.mock.calls.length).toBeGreaterThan(pages));
    expect(bridge.getProfile.mock.calls.length).toBe(profiles + 1);
  });

  it("trop tôt : le dit, et garde le profil affiché", async () => {
    const bridge = await open();
    bridge.refreshProfile.mockRejectedValue("too_soon");
    await reload();
    // En avis, hors de la page : rien ne bouge dans l'écran.
    expect((await screen.findByText(/Déjà à jour/)).closest(".ui-toasts")).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByText("Lavande").length).toBeGreaterThan(0);
  });
});

describe("maîtrise d'un profil consulté", () => {
  it("vient du serveur ; la mienne reste celle du client", async () => {
    const bridge = await open();
    expect(bridge.getPlayerMastery).not.toHaveBeenCalled();
    bridge.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve(JSON.parse(JSON.stringify(page).replaceAll('"puuid-me"', `"${puuid}"`)) as typeof page);
    });
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "Faker#KR1{Enter}");
    await waitFor(() => expect(bridge.getPlayerMastery).toHaveBeenCalledWith("puuid-Faker"));
    await vi.waitFor(() => expect([...screen.getByRole("main").querySelectorAll<HTMLElement>("[data-tip]")].filter((e) => /123\s456 points/.test(e.dataset.tip!)).length).toBeGreaterThan(0));
  });
});
