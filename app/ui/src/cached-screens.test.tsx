import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { cachedBridge } from "./bridge/cache";
import { sampleSettings, sampleState } from "./fixtures";
import { fakeBridge, type FakeBridge } from "./testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), sampleSettings({ serverUrl: "https://a.example" }));
let now = 1_000_000;
const start = (base: FakeBridge) =>
  render(
    <BridgeContext.Provider value={cachedBridge(base, localStorage, () => now)}>
      <App />
    </BridgeContext.Provider>,
  );
const nav = (name: RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** Le serveur tombe : tout ce qui le lit échoue. */
const down = (base: FakeBridge) => {
  for (const m of ["getHome", "getTierlist", "getRotation", "getPatchChanges", "getChampionStats", "getLeaderboard", "getProfile"] as const)
    base[m].mockRejectedValue("unreachable");
};

async function visit() {
  await screen.findByRole("main", { name: "Tableau de bord" });
  await nav(/Tier list/);
  await screen.findByRole("table");
  await userEvent.click((await screen.findAllByRole("button", { name: "Ouvrir la page de Ahri" }))[0]!);
  await screen.findByRole("group", { name: "Rôle" });
  await nav(/Classements/);
  await screen.findByText("Joueur5");
}

describe("redémarrage serveur en panne : la dernière réponse reste à l'écran", () => {
  beforeEach(() => localStorage.clear());

  it("tier list, page champion et classement", async () => {
    const base = idle();
    start(base);
    await visit();
    cleanup();
    now += 3_600_000;
    down(base);
    start(base);
    await visit();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await nav(/Tier list/);
    expect(within(await screen.findByRole("table")).getAllByRole("row").length).toBeGreaterThan(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
