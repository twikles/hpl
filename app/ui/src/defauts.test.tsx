import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleCatalog, sampleState } from "./fixtures";
import { fakeBridge, sampleAccount, type FakeBridge, withTierTable } from "./testing";

const idle = (over = {}) => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, ...over });
const open = (bridge: FakeBridge, tab?: "tierlist" | "matchups") =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => vi.useRealTimers());

withTierTable();

describe("petits défauts", () => {
  it("le catalogue est relu quand le patch change", async () => {
    const bridge = fakeBridge(idle({ patch: "26.10" }));
    open(bridge, "tierlist");
    await screen.findByRole("table");
    const before = bridge.getCatalog.mock.calls.length;
    bridge.getCatalog.mockResolvedValue({ ...sampleCatalog(), version: "26.11.1" });
    await act(async () => bridge.emit(idle({ patch: "26.11" })));
    expect(bridge.getCatalog.mock.calls.length).toBe(before + 1);
    // Plus de sélection : pas de patch, rien à relire.
    await act(async () => bridge.emit(idle({ patch: null })));
    await act(async () => bridge.emit(idle({ patch: "26.11" })));
    expect(bridge.getCatalog.mock.calls.length).toBe(before + 1);
  });

  it("un échec d'ajout de compte s'efface en fermant la boîte ; une bascule ratée est dite", async () => {
    const lavande = sampleAccount("Lavande");
    const pivoine = sampleAccount("Pivoine");
    const bridge = fakeBridge(idle(), undefined, { accounts: { accounts: [lavande, pivoine], active: lavande.riotId } });
    bridge.addAccount.mockRejectedValue("not_found");
    bridge.setActiveAccount.mockRejectedValue("server");
    open(bridge);
    const card = () => userEvent.click(document.querySelector<HTMLButtonElement>(".acc-card")!);
    await screen.findAllByText("Lavande");
    await card();
    await userEvent.type(screen.getByRole("dialog").querySelector("input")!, "Perdu#EUW{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await card();
    await card();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: /Pivoine/ })[0]!);
    await card();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it.each([
    ["tierlist", "getTierlist"],
    ["matchups", "getChampionMatchups"],
  ] as const)("%s : une panne passagère est redemandée toute seule", async (tab, method) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = fakeBridge(idle());
    bridge[method].mockRejectedValue("unreachable");
    open(bridge, tab);
    await tick(500);
    if (tab === "matchups") {
      fireEvent.click(screen.getByRole("button", { name: /^Champion :/ }));
      await tick(100);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Ahri/ }));
      await tick(100);
    }
    const before = bridge[method].mock.calls.length;
    expect(before).toBeGreaterThan(0);
    await tick(5_500);
    expect(bridge[method].mock.calls.length).toBeGreaterThan(before);
  });
});
